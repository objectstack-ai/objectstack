// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * # Which deletes over MCP a person confirms, and how they are asked
 *
 * `delete_record` and `delete_records` take the caller's own `confirm: true` as
 * the approval of one delete only: one record, named by the person, that the
 * recycle bin keeps. Every other confirmed call only ASKS for the delete, and a
 * person confirms it ("Deletes" of `AI_ACTION_CONFIRMATION_CAPABILITY`,
 * `@objectstack/spec/contracts`, the maintainer's decision on #48181):
 *
 * - every `delete_records` call (`bulk`);
 * - a delete the recycle bin does not keep (`permanent`);
 * - a single delete past `SINGLE_DELETE_CONFIRMATION_WINDOW` (`repeated`).
 *
 * The person is asked as `run_action` asks them: in their client when it can be
 * elicited, else through the host's pending-confirmation service, else the call
 * is refused. Nothing is deleted before the answer.
 *
 * This module owns the question, the hand-off and the sentences. What needs the
 * host (is there a bin, how many single deletes has this person had, where is
 * the service) is the bridge's {@link McpDeleteDoor}.
 */

import { referenceTargetOf, resolveDisplayField, type DisplayNameObjectMeta } from '@objectstack/spec/data';
import {
  SINGLE_DELETE_CONFIRMATION_WINDOW,
  type ActionConfirmationPending,
  type ActionConfirmationRefusalReason,
  type RecordDeleteConfirmationHandOff,
  type RecordDeleteTarget,
} from '@objectstack/spec/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  asksCapableClients,
  confirmationAskerFor,
  confirmationQuestionId,
  confirmationQuestionText,
  type McpToolCallExtra,
} from './action-confirmation-elicitation.js';

/**
 * What the delete tools ask the host about the caller's deletes
 * ({@link import('./mcp-http-tools.js').McpDataBridge.deleteDoor}). Bound to
 * the caller the bridge is bound to.
 */
export interface McpDeleteDoor {
  /** Whether a delete of a record of `object` is for good: no recycle bin keeps it. */
  permanent(object: string): Promise<boolean>;
  /**
   * Of `recordIds`, all read as the caller, the ones a person can be asked
   * about. Every one when the caller may delete records of `object`; else, one
   * by one, those they may delete themselves (`allowDeleteOwn`). Throws what the
   * delete itself would be refused with when the object exposes no delete or
   * none of them is left; an empty list is admitted empty. `refusal` is why the others are left out.
   */
  admit(object: string, recordIds: readonly string[]): Promise<{ recordIds: readonly string[]; refusal?: unknown }>;
  /**
   * Take one of this person's unconfirmed single deletes
   * (`SINGLE_DELETE_CONFIRMATION_WINDOW`): a function that gives it back when
   * the delete did not happen, or `undefined` when none is left or the count
   * cannot be read, and a person confirms the delete.
   */
  takeSingleDelete(): Promise<(() => Promise<void>) | undefined>;
  /**
   * Hand the delete to the host's pending-confirmation service, or say that
   * there is none (`none`) or that the one there is takes no deletes
   * (`not_accepted`: its `accepts` does not list them).
   */
  submit(handOff: RecordDeleteConfirmationHandOff): Promise<{ pendingId: string } | { unavailable: 'none' | 'not_accepted' }>;
}

/** Why a person confirms this delete. */
export type DeleteConfirmationCause = 'bulk' | 'permanent' | 'repeated';

/** The `door` a hand-off from the MCP tools names. */
const MCP_DOOR = 'mcp';

/** How many records a hand-off and a question name by title; the rest show their id. */
export const DELETE_CONFIRMATION_NAMED_RECORDS = 10;

/** The stored fields a hand-off is built from, read as the caller beside the id. */
export interface DeleteTargetFields {
  /** The fields to read, `id` first. */
  fields: string[];
  /** The object's title field, when the caller's definition shows it. */
  titleField?: string;
  /** The fields through which a record refers to another record of the same object. */
  selfReferences: string[];
}

/** The fields {@link deleteTargets} needs of `objectName`, among those the caller's own definition `def` shows. */
export function deleteTargetFields(def: Record<string, unknown> | undefined, objectName: string): DeleteTargetFields {
  const map = def?.fields;
  const fields = map !== null && typeof map === 'object' && !Array.isArray(map) ? (map as Record<string, unknown>) : {};
  const shown = (name: string | undefined): name is string => name !== undefined && Object.prototype.hasOwnProperty.call(fields, name);
  const title = def ? resolveDisplayField(def as DisplayNameObjectMeta) : undefined;
  const titleField = shown(title) && title !== 'id' ? title : undefined;
  const selfReferences = Object.keys(fields).filter((name) => {
    const field = fields[name] as { type?: unknown } | null | undefined;
    try {
      const target = referenceTargetOf(field);
      // A `tree` field's target is its own object, and the key is optional on it.
      return target === objectName || (field?.type === 'tree' && target === undefined);
    } catch {
      return false;
    }
  });
  return {
    fields: [...new Set([
      'id',
      ...(shown('updated_at') ? ['updated_at'] : []),
      ...(titleField !== undefined ? [titleField] : []),
      ...selfReferences,
    ])],
    ...(titleField !== undefined ? { titleField } : {}),
    selfReferences,
  };
}

/** An ISO-8601 date-time with its zone: the one text the version check compares as an instant. */
const ABSOLUTE_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** `updated_at` as a version, or `undefined` when it names no instant (none stored, or masked for this caller). */
function versionOf(updatedAt: unknown): string | undefined {
  const at = updatedAt instanceof Date || typeof updatedAt === 'number' ? new Date(updatedAt) : undefined;
  if (at) return Number.isNaN(at.getTime()) ? undefined : at.toISOString();
  return typeof updatedAt === 'string' && ABSOLUTE_INSTANT.test(updatedAt) ? updatedAt : undefined;
}

/** The ids a stored reference holds: one, or a list. */
function referredIds(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value])
    .filter((v): v is string | number => typeof v === 'string' || typeof v === 'number')
    .map(String);
}

/**
 * The records of a delete, in the order they are deleted: `ids`' own, except
 * that a record referring to another one of the list comes before it. Deleting
 * the referred-to record first would clear the reference on the other and so
 * change it, and the walk would then report our own write as somebody's edit.
 */
export function deleteTargets(
  ids: readonly string[],
  rows: ReadonlyMap<string, Record<string, unknown>>,
  plan: DeleteTargetFields,
): RecordDeleteTarget[] {
  const referrers = new Map<string, string[]>();
  for (const id of ids) {
    for (const field of plan.selfReferences) {
      for (const referred of referredIds(rows.get(id)?.[field])) {
        if (referred === id || !rows.has(referred)) continue;
        referrers.set(referred, [...(referrers.get(referred) ?? []), id]);
      }
    }
  }
  const ordered: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string): void => {
    if (seen.has(id)) return;
    seen.add(id);
    for (const referrer of referrers.get(id) ?? []) visit(referrer);
    ordered.push(id);
  };
  ids.forEach(visit);
  return ordered.map((id, index) => {
    const row = rows.get(id);
    const version = versionOf(row?.updated_at);
    const title = plan.titleField !== undefined ? row?.[plan.titleField] : undefined;
    const name = index < DELETE_CONFIRMATION_NAMED_RECORDS && (typeof title === 'string' || typeof title === 'number')
      ? confirmationQuestionText(String(title))
      : undefined;
    return { id, ...(version !== undefined ? { version } : {}), ...(name !== undefined ? { name } : {}) };
  });
}

/** What the delete tools know of a delete before anyone is asked. */
export interface DeleteToConfirm {
  toolName: RecordDeleteConfirmationHandOff['toolName'];
  objectName: string;
  records: readonly RecordDeleteTarget[];
  /** How many records the selection matched, when more than {@link records} and known. */
  matched?: number;
  /** The selection matched more records than {@link records}. */
  more?: boolean;
  /** Records the caller reads and may not delete: nobody is asked about them. */
  leftOut?: readonly string[];
  permanent: boolean;
  cause: DeleteConfirmationCause;
}

/** Who can be asked on this call, and what may be shown there. */
export interface DeleteConfirmationChannel {
  server: McpServer;
  extra: McpToolCallExtra | undefined;
  door: McpDeleteDoor | undefined;
  /** The token may read records, so a record's title may be shown in the client. */
  showNames: boolean;
  /** The caller has `delete_records`, so a run of single deletes can be one call. */
  offersBulkDelete: boolean;
}

/** What asking came to. */
export type DeleteConfirmationOutcome =
  | { kind: 'accepted' }
  | { kind: 'pending'; pending: ActionConfirmationPending }
  | { kind: 'refused'; reason: ActionConfirmationRefusalReason; message: string };

const records = (n: number): string => (n === 1 ? '1 record' : `${n} records`);

/** The question the person reads in their client: one fact per line, ids before titles, as `run_action` asks. */
export function deleteConfirmationQuestion(asked: DeleteToConfirm, showNames: boolean): string {
  const { length } = asked.records;
  const shown = asked.records.slice(0, DELETE_CONFIRMATION_NAMED_RECORDS);
  const unversioned = asked.records.filter((r) => r.version === undefined).length;
  return [
    'Your AI assistant asks to delete records. Nothing has been deleted yet.',
    `Object: ${confirmationQuestionId(asked.objectName)}`,
    `Records: ${length}${asked.more ? (asked.matched !== undefined ? ` of the ${asked.matched} that match` : ', and more match') : ''}`,
    asked.permanent
      ? 'Deleted for good: the recycle bin does not keep them, so nobody can restore them.'
      : 'Kept in the recycle bin.',
    ...shown.flatMap((r) => [
      `Record id: ${confirmationQuestionId(r.id)}`,
      ...(showNames && r.name !== undefined ? [`Record title: ${r.name}`] : []),
    ]),
    ...(length > shown.length ? [`And ${length - shown.length} more.`] : []),
    ...(unversioned > 0 ? [`Not checked for changes made while you decide: ${unversioned}.`] : []),
    'Accept deletes exactly these records, as you. Decline deletes none.',
  ].join('\n');
}

const { deletes, minutes } = SINGLE_DELETE_CONFIRMATION_WINDOW;

/** Why this delete needs a person, as a clause. */
function causeOf(asked: DeleteToConfirm, offersBulkDelete: boolean): string {
  switch (asked.cause) {
    case 'bulk':
      return `a person confirms every delete_records call${asked.permanent ? ', and these records are deleted for good' : ''}`;
    case 'permanent':
      return 'the recycle bin does not keep this record, so a person confirms the delete';
    case 'repeated':
      return `a person confirms single deletes past ${deletes} in ${minutes} minutes`
        + (offersBulkDelete ? ' (put the remaining records in one delete_records call, so they are asked once)' : '');
  }
}

/**
 * Ask the person about one delete: in their client when this call can be
 * elicited (their answer is final, and never handed off), else through the
 * host's pending-confirmation service, else refused.
 */
export async function confirmDelete(asked: DeleteToConfirm, channel: DeleteConfirmationChannel): Promise<DeleteConfirmationOutcome> {
  const { toolName, objectName } = asked;
  const on = `${toolName} on '${objectName}' (${records(asked.records.length)})`;
  const cause = causeOf(asked, channel.offersBulkDelete);
  const refused = (reason: ActionConfirmationRefusalReason, said: string): DeleteConfirmationOutcome => ({
    kind: 'refused',
    reason,
    message: `${on}: nothing was deleted. confirm: true only asks for this delete: ${cause}. ${said}`,
  });

  const ask = confirmationAskerFor(channel.server, channel.extra);
  if (ask) {
    switch (await ask(deleteConfirmationQuestion(asked, channel.showNames))) {
      case 'accept': return { kind: 'accepted' };
      case 'decline': return refused('declined', 'They were asked in their client and declined. Do not retry unless they ask again.');
      case 'timed_out':
        return refused('timed_out', 'They were asked in their client and did not answer in time; a later answer deletes nothing. Retry only when they are there to answer.');
      default: return refused('cancelled', 'They were asked in their client and dismissed the question. Retry only if they ask again.');
    }
  }

  const handOff: RecordDeleteConfirmationHandOff = {
    kind: 'record_delete',
    toolName,
    objectName,
    records: asked.records,
    ...(asked.more ? { more: true as const } : {}),
    ...(asked.more && asked.matched !== undefined ? { matched: asked.matched } : {}),
    permanent: asked.permanent,
    door: MCP_DOOR,
  };
  const submitted = channel.door ? await channel.door.submit(handOff) : { unavailable: 'none' as const };
  if ('unavailable' in submitted) {
    return refused(
      'no_confirmation_service',
      (submitted.unavailable === 'not_accepted'
        ? 'This server\'s pending-confirmation service does not take deletes, so nobody can be asked through it. '
        : 'This server has no pending-confirmation service to ask them through. ')
        + 'A person deletes in the app instead'
        + (asksCapableClients(channel.server, channel.extra)
          ? ', or connect a client that supports confirmation (the MCP elicitation capability), which asks them in place.'
          : '.'),
    );
  }
  if (typeof submitted.pendingId !== 'string' || submitted.pendingId === '') {
    throw new Error(`The pending-confirmation service answered no pendingId for ${on}; nothing was deleted and no confirmation can be tracked.`);
  }
  return {
    kind: 'pending',
    pending: {
      status: 'pending_confirmation',
      pendingId: submitted.pendingId,
      message:
        `${on}: nothing was deleted yet. ${cause[0]!.toUpperCase()}${cause.slice(1)}. A confirmation request was sent to the `
        + `person this call runs as, who approves or rejects it in the app. If they approve, exactly ${asked.records.length === 1 ? 'this record is' : 'these records are'} `
        + `deleted, ${asked.permanent ? 'for good' : 'and the recycle bin keeps them'}. Do not send the delete again. `
        + (asked.leftOut?.length
          ? `Left out, because this person may not delete them: ${records(asked.leftOut.length)} (${asked.leftOut.slice(0, DELETE_CONFIRMATION_NAMED_RECORDS).join(', ')}${asked.leftOut.length > DELETE_CONFIRMATION_NAMED_RECORDS ? ', ...' : ''}). `
          : '')
        + `Pending confirmation: ${submitted.pendingId}.`,
      actionName: toolName,
      objectName,
    },
  };
}

/**
 * Whether a throw from a delete at a version says that the record changed since
 * it was read: the data door's version check and the engine's own precondition
 * answer `CONCURRENT_UPDATE`, which a package's rule may also throw about
 * something else.
 */
export function isRecordChanged(err: unknown): boolean {
  const e = err as { code?: unknown; currentVersion?: unknown; precondition?: unknown } | null | undefined;
  return e?.code === 'CONCURRENT_UPDATE' && ('currentVersion' in e || e.precondition === 'changed');
}
