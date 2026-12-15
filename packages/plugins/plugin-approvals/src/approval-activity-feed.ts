// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#35723] Approval steps on the record's activity stream.
 *
 * The record page's 动态 stream draws `sys_activity` rows. Until this module
 * nothing wrote one for an approval, so a record under approval showed no
 * approval in its activity: the stream's one-line approval entry (the
 * `approval` feed kind, with 「看审批」 opening the record's approvals) was
 * reachable only from items a host supplied by hand.
 *
 * ## The producer
 *
 * {@link bindApprovalActivityFeed}: an `afterInsert` hook on the decision log,
 * `sys_approval_action`. Every approval step already lands there, one row per
 * step, written by `ApprovalService` with the record it governs copied onto
 * the row (`object_name` + `record_id`, the request's pointer pair). For each
 * row of a kind in {@link APPROVAL_ACTIVITY_STEPS} — `submit`, `approve`,
 * `reject`, `recall`, `revise` (sent back for revision), `resubmit`,
 * `cancel` and [ADR-0019 amendment R5, #40399] `restore` (the record put
 * back to its values before submission, 「已恢复为提交前的值」; where it put back
 * no field, that none was; where the write was refused, that the values were
 * not put back, with the platform's cause in its own line where the cause
 * was the platform's and not a rule or a hook of the app) — the hook
 * appends one `sys_activity` row about that record. Reading the decision log rather than calling in from each decision
 * method keeps `approval-service.ts` untouched, and a step the service learns
 * to record in a new place reaches the stream with no second call site.
 *
 * The row is shaped as ADR-0052 §5 says a domain event rides the ActivityPointer
 * model, so no published vocabulary moves:
 *
 *  - `type` stays domain-NEUTRAL: `system`, a built-in value only the platform
 *    may write (`SYS_ACTIVITY_PLATFORM_TYPES`; the app activity door refuses
 *    it), so an app cannot write a row that reads as an approval step;
 *  - the domain kind rides in `metadata.kind` ({@link APPROVAL_ACTIVITY_KIND}),
 *    with the step's action kind, its stored label, and the two machine names
 *    the label is translated by (`flow_name`, `step_name`) beside it;
 *  - `source_object` / `source_id` point at the request
 *    (`sys_approval_request`), the entity the entry drills to.
 *
 * The console reads exactly that triple as the `approval` feed kind
 * (`recordActivityFeed.ts` in `@object-ui/plugin-detail`, which restates the
 * three values because it cannot depend on this server plugin).
 *
 * The row carries no decision comment and no snapshot value: it is the one
 * line the stream draws, and the request's detail stays on the approvals tab.
 *
 * [#35723 L1 N2] An object with `enable.activities: false` gets no entry, as
 * the CRUD mirror writes none for it (`audit-writers.ts`): that flag stops
 * mirroring into the object's timeline and hides the timeline, so an entry
 * there would be written for no reader.
 *
 * ## In the reader's language
 *
 * `summary` is the line composed in English from this plugin's catalog
 * (`approvalActivity*` in `translations/messages.ts`, {@link APPROVAL_ACTIVITY_STEPS}),
 * the text every reader of the column without a locale is served — the shape
 * #26167 gave the CRUD mirror (`activity-summary-message.ts` in plugin-audit):
 * the sentence is stored with its CODE beside it (here the step's `action` and
 * the step's machine names in `metadata`), and a read re-composes it per
 * reader. {@link bindApprovalActivityLocale}, an engine middleware on
 * `sys_activity`, does that for a non-system read that carries a locale, with
 * the approvals door's own lookup (`readerLabelsFor`, `reader-locale-labels.ts`):
 * the sentence is `messages.approvalActivity*` in the reader's locale, and the
 * step label is `flows.<flow>.approvals.<node_id>.label` read the way the
 * approvals door reads it, else the stored label. ⛔ Nothing here is a second
 * negotiation or a second label rule. Nothing is re-composed for a system read,
 * a read with no locale or no `i18n` service, a key the locale's pack misses,
 * or a row whose `summary` the read was not served — the stored line stands.
 *
 * ## The fields a restore put back
 *
 * [ADR-0019 amendment R5, #40399] The restored field names are never stored
 * where a predicate can reach them; the served entry is narrowed per reader.
 * Neither the stored line nor the stored metadata names a field: the names
 * stay where the restore wrote them, the restore action row's `internal: true`
 * `restore_outcome` column, which no `find` serves and no query may name. On
 * a non-system read the same middleware reads that column for each `restore`
 * entry that put fields back — the request's one `restore` row (`source_id`
 * is the request), by id through the engine's
 * `resolveInternalField` ({@link restoredFieldsByRequest}) — and narrows the
 * names to the fields the reader may read: the approvals door's
 * field-visibility answer (`resolveReadableSnapshotFields`, failing closed),
 * the rule the door's own `restore` member is narrowed by. The kept names are
 * served in the metadata (`restored_fields`), and for a reader with a locale
 * drawn by their labels in its line (`approvalActivityRestoredFields`): each
 * field's label as `GET /meta/object` serves it (`translateObject`,
 * {@link restoredFieldLabelsFor}). No source, no answer, no row or a throw
 * names no field; a reader who may read none of them reads the plain line and
 * metadata with no `restored_fields`. A refused entry and an `unchanged` one
 * name no field.
 *
 * ## Who reads it
 *
 * The card's rule: an approval entry is read by the same users who can read
 * the record's approvals. `sys_activity`'s own gate (plugin-audit's
 * parent-record gate) keeps a row whenever its record is readable, which here
 * would switch the record-reader tier on for every object, against its default
 * OFF (`request-read-gate.ts` says why that gate is not this one).
 *
 * {@link bindApprovalActivityReadGate} therefore narrows `sys_activity` reads
 * once more, for the approval rows alone: a row whose `source_object` is
 * `sys_approval_request` is kept only when its `source_id` is a request the
 * approvals door would serve the caller. ⛔ Nothing here decides who may see a
 * request: the answer is the approvals service's own
 * ({@link RequestVisibilitySource}, the same source the generic door's gates on
 * the request tables read), and a read that names the record (`object_name` +
 * `record_id` both pinned, as the record page reads its stream) is asked with
 * that record, so an object that opted into the record-reader tier serves its
 * readers there too. Every other row passes untouched; plugin-audit's gate
 * still applies on top, so a reader must also be able to read the record.
 *
 * Added as a conjunct of `ast.where` on `find`, `findOne`, `count` and
 * `aggregate`, so the record page's `timeline` count and its rows agree. Fails
 * CLOSED for the approval rows only: when the source cannot answer, the read
 * keeps every other row and no approval row.
 *
 * ## What stays as it was
 *
 * A deployment without plugin-audit has no `sys_activity`; the hook then writes
 * nothing. A failed append never fails the approval step: the decision log row
 * is the record of the step, and the activity row a projection of it. The
 * failure is logged at `error` once, with what is lost and the fix.
 * `sys_activity` keeps its own lifecycle (entries are reaped after 14 days);
 * the approvals tab keeps the full history.
 */

import { createFieldPresenceProbe } from '@objectstack/metadata-core';
import type { ApprovalActionKind } from '@objectstack/spec/contracts';
import { translateObject, type ObjectLike, type ResolveOptions, type TranslationBundle } from '@objectstack/spec/system';
import { pinnedEquality } from './payload-predicate-guard.js';
import { APPROVAL_REQUEST_OBJECT, type MiddlewareEngine } from './payload-redaction-middleware.js';
import { REQUEST_READ_OPS, type RequestVisibilitySource } from './request-read-gate.js';
import { fieldListOf, resolveReadableSnapshotFields, type FieldVisibilitySource } from './payload-redaction.js';
import { approvalMessageKey, interpolate } from './approval-notification-text.js';
import {
  flowNameOfProcess,
  negotiatedReaderLocale,
  readerLabelsFor,
  type ReaderLabelI18n,
  type ReaderLabels,
  type ReaderObjectSource,
} from './reader-locale-labels.js';
import { enMessages, type ApprovalMessageId } from './translations/messages.js';
import {
  restorePutBackNothing,
  restoreRefusalCauseOfNote,
  storedRestoreFields,
  RESTORE_ACTION_KIND,
  RESTORE_OUTCOME_COLUMN,
} from './approval-service/prior-values-restore.js';

/** The activity stream's table (plugin-audit's). */
export const ACTIVITY_OBJECT = 'sys_activity';

/** The decision log the producer reads. */
export const APPROVAL_ACTION_OBJECT = 'sys_approval_action';

/** `sys_activity.type` of an approval entry: domain-neutral and platform-only (ADR-0052 §5). */
export const APPROVAL_ACTIVITY_TYPE = 'system';

/** `metadata.kind` of an approval entry: the domain kind (ADR-0052 §5). */
export const APPROVAL_ACTIVITY_KIND = 'approval';

/** `sys_activity.source_object` of an approval entry: the request it drills to. */
export const APPROVAL_ACTIVITY_SOURCE_OBJECT = APPROVAL_REQUEST_OBJECT;

/** The hook package the producer binds under, so a second `start()` replaces it. */
export const APPROVAL_ACTIVITY_HOOK_PACKAGE = 'plugin-approvals:activity';

/**
 * [ADR-0019 amendment R5, #40399] How a `restore` entry ended, when not as
 * its line says: `unchanged`, no field was put back; `refused`, a rule or a
 * hook of the app refused the write; `refused_*`, the platform's three causes
 * (`RestoreRefusalCause` in `prior-values-restore.ts`).
 */
export type ApprovalActivityVariant =
  | 'unchanged'
  | 'refused'
  | 'refused_unreadable'
  | 'refused_kept_changing'
  | 'refused_unguarded';

const ACTIVITY_VARIANTS: ReadonlySet<string> = new Set<ApprovalActivityVariant>([
  'unchanged', 'refused', 'refused_unreadable', 'refused_kept_changing', 'refused_unguarded',
]);

/** The catalog sentences of one step kind: its line, and for a decision at a step the twin naming the step. */
export interface ApprovalActivityStep {
  line: ApprovalMessageId;
  stepped?: ApprovalMessageId;
  /** The line of a step whose write a rule or a hook of the app refused (a `restore` row that carries its refusal). */
  refused?: ApprovalMessageId;
  /** [#40399] The line of each other way a `restore` entry ended ({@link ApprovalActivityVariant}). */
  variants?: Readonly<Partial<Record<ApprovalActivityVariant, ApprovalMessageId>>>;
  /**
   * [#40399] The line naming the fields the step put back (`{{fields}}`), and
   * the separator their labels are joined by: drawn per reader, never stored.
   */
  named?: { line: ApprovalMessageId; separator: ApprovalMessageId };
}

/**
 * The approval steps the stream shows, each with the catalog sentence its
 * entry is written with (`translations/messages.ts`). A kind not listed (a
 * reminder, a reassignment, a thread comment, …) writes no entry.
 */
export const APPROVAL_ACTIVITY_STEPS: Readonly<Partial<Record<ApprovalActionKind, ApprovalActivityStep>>> = Object.freeze({
  submit: { line: 'approvalActivitySubmitted' },
  approve: { line: 'approvalActivityApproved', stepped: 'approvalActivityApprovedStep' },
  reject: { line: 'approvalActivityRejected', stepped: 'approvalActivityRejectedStep' },
  recall: { line: 'approvalActivityRecalled' },
  revise: { line: 'approvalActivitySentBack', stepped: 'approvalActivitySentBackStep' },
  resubmit: { line: 'approvalActivityResubmitted' },
  cancel: { line: 'approvalActivityCancelled' },
  // [ADR-0019 amendment R5] The STORED entry names no field: a reader is
  // named only the fields they may read. A read resolves the fields put back
  // from the restore's own outcome and draws them by label, narrowed to that
  // reader (`named`).
  // [#40399] An outcome that put back no field is not drawn as restored, and
  // each platform cause of a refusal has its own line.
  restore: {
    line: 'approvalActivityRestored',
    named: { line: 'approvalActivityRestoredFields', separator: 'approvalActivityRestoredFieldSeparator' },
    refused: 'approvalActivityRestoreRefused',
    variants: {
      unchanged: 'approvalActivityRestoreUnchanged',
      refused_unreadable: 'approvalActivityRestoreRefusedUnreadable',
      refused_kept_changing: 'approvalActivityRestoreRefusedKeptChanging',
      refused_unguarded: 'approvalActivityRestoreRefusedUnguarded',
    },
  },
});

/**
 * [ADR-0019 amendment R5, #40399] The member of a `restore` entry's SERVED
 * metadata that names the fields put back (field names, never values),
 * narrowed to the reader ({@link narrowRestoredFields}). Never stored.
 */
export const RESTORED_FIELDS_MEMBER = 'restored_fields';

/** `sys_activity.summary` holds at most this many characters. */
const SUMMARY_MAX = 500;

/** The kernel logger's slice used here (`Logger` in `@objectstack/spec/contracts`). */
type Logger = {
  warn: (message: string, meta?: Record<string, any>) => void;
  error?: (message: string, error?: Error, meta?: Record<string, any>) => void;
};

/** The engine slice the producer needs. */
export interface ApprovalActivityEngine {
  registerHook(event: string, handler: (ctx: any) => unknown, options?: Record<string, unknown>): void;
  unregisterHooksByPackage?(packageId: string): number;
  insert(object: string, data: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
  find(object: string, options?: Record<string, unknown>): Promise<unknown>;
  getSchema?(object: string): unknown;
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

/**
 * The catalog sentence of a step and its params: the step's twin naming the
 * step's label where the kind has one and a label is known
 * (`Approved · Manager review`), else its line. `null` for a kind the stream
 * does not show.
 */
export function approvalActivityMessage(
  kind: string,
  stepLabel: unknown,
  variant: boolean | ApprovalActivityVariant = false,
  fields?: string,
): { id: ApprovalMessageId; params: Record<string, string> } | null {
  const step = Object.prototype.hasOwnProperty.call(APPROVAL_ACTIVITY_STEPS, kind)
    ? APPROVAL_ACTIVITY_STEPS[kind as ApprovalActionKind]
    : undefined;
  if (!step) return null;
  const which = variant === true ? 'refused' : variant === false ? undefined : variant;
  const own = which ? step.variants?.[which] : undefined;
  if (own) return { id: own, params: {} };
  if (which && which !== 'unchanged' && step.refused) return { id: step.refused, params: {} };
  // [#40399] Only a step that ended as its line says names the fields it put back.
  const named = !which && step.named ? text(fields) : null;
  if (named && step.named) return { id: step.named.line, params: { fields: named } };
  const label = step.stepped ? text(stepLabel) : null;
  return label && step.stepped ? { id: step.stepped, params: { step: label } } : { id: step.line, params: {} };
}

/** The summary an approval entry is written with: its catalog sentence in English ({@link approvalActivityMessage}). */
export function approvalActivitySummary(
  kind: string,
  stepLabel: unknown,
  variant: boolean | ApprovalActivityVariant = false,
): string | null {
  const message = approvalActivityMessage(kind, stepLabel, variant);
  return message ? interpolate(enMessages[message.id], message.params).slice(0, SUMMARY_MAX) : null;
}

/** What the entry names of the person who took the step. */
export interface ApprovalActivityActor {
  name: string | null;
  avatarUrl: string | null;
}

/**
 * The `sys_activity` row for one decision-log row, or `null` when the row is
 * not a step the stream shows or names no record.
 */
export function approvalActivityRow(
  action: Record<string, unknown>,
  actor: ApprovalActivityActor,
  flowName?: string | null,
): Record<string, unknown> | null {
  const kind = text(action.action);
  const object = text(action.object_name);
  const recordId = action.record_id == null ? null : String(action.record_id);
  const requestId = action.request_id == null ? null : String(action.request_id);
  if (!kind || !object || !recordId || !requestId) return null;
  const variant = kind === 'restore' ? restoreActivityVariant(action) : undefined;
  const refused = variant !== undefined && variant !== 'unchanged';
  const summary = approvalActivitySummary(kind, action.step_label, variant ?? false);
  if (!summary) return null;
  const actorId = text(action.actor_id);
  const stepLabel = text(action.step_label);
  const stepName = text(action.step_name);
  const flow = text(flowName);
  return {
    type: APPROVAL_ACTIVITY_TYPE,
    timestamp: text(action.created_at) ?? new Date().toISOString(),
    summary,
    actor_id: actorId,
    ...(actorId && actor.name ? { actor_name: actor.name } : {}),
    ...(actorId && actor.avatarUrl ? { actor_avatar_url: actor.avatarUrl } : {}),
    object_name: object,
    record_id: recordId,
    source_object: APPROVAL_ACTIVITY_SOURCE_OBJECT,
    source_id: requestId,
    metadata: JSON.stringify({
      kind: APPROVAL_ACTIVITY_KIND,
      action: kind,
      ...(refused ? { refused: true } : {}),
      ...(variant ? { variant } : {}),
      ...(stepLabel ? { step_label: stepLabel } : {}),
      ...(flow && stepName ? { flow_name: flow, step_name: stepName } : {}),
    }),
  };
}

/**
 * [ADR-0019 amendment R5, #40399] How a `restore` row ended, read off the row
 * as written (the hook is handed the whole stored row): a `comment` is written
 * only on a refusal, and names its cause (`restoreRefusalCauseOfNote`); a
 * `restore_outcome` that names no field as `restored` put back nothing.
 * `undefined` for a restore that put a field back.
 */
function restoreActivityVariant(action: Record<string, unknown>): ApprovalActivityVariant | undefined {
  const cause = restoreRefusalCauseOfNote(action.comment);
  if (cause) return cause === 'app' ? 'refused' : `refused_${cause}`;
  const fields = storedRestoreFields(action[RESTORE_OUTCOME_COLUMN]);
  if (fields && restorePutBackNothing(fields)) return 'unchanged';
  return undefined;
}

/**
 * [ADR-0019 amendment R5, #40399] The fields a stored `restore_outcome` put
 * back, by name, in the order it holds them: its members whose outcome is
 * `restored`. Names only, never a value; a skipped field is not one of them.
 */
function restoredFieldNames(raw: unknown): string[] {
  const fields = storedRestoreFields(raw);
  return fields ? Object.keys(fields).filter((field) => fields[field] === 'restored') : [];
}

/**
 * Bind the producer: one `sys_activity` row per approval step written to
 * `sys_approval_action` (see the header).
 */
export function bindApprovalActivityFeed(engine: ApprovalActivityEngine, logger?: Logger): void {
  engine.unregisterHooksByPackage?.(APPROVAL_ACTIVITY_HOOK_PACKAGE);
  const has = createFieldPresenceProbe(engine);
  let reported = false;

  const actorOf = async (userId: string): Promise<ApprovalActivityActor> => {
    const none = { name: null, avatarUrl: null };
    try {
      const schema: any = engine.getSchema?.('sys_user');
      const titleField = typeof schema?.nameField === 'string' && has('sys_user', schema.nameField)
        ? schema.nameField
        : has('sys_user', 'name') ? 'name' : null;
      const avatarField = has('sys_user', 'image') ? 'image' : null;
      if (!titleField && !avatarField) return none;
      const rows = await engine.find('sys_user', {
        where: { id: userId },
        fields: ['id', ...(titleField ? [titleField] : []), ...(avatarField ? [avatarField] : [])],
        limit: 1,
        context: { isSystem: true },
      });
      const row: any = Array.isArray(rows) ? rows[0] : undefined;
      if (!row) return none;
      return {
        name: titleField ? text(row[titleField]) : null,
        avatarUrl: avatarField ? text(row[avatarField]) : null,
      };
    } catch {
      return none;
    }
  };

  /** The flow a request runs (`process_name` without `flow:`), the key its step label is translated by. */
  const flowOf = async (requestId: unknown, transaction: unknown): Promise<string | null> => {
    if (requestId == null) return null;
    try {
      const rows = await engine.find(APPROVAL_ACTIVITY_SOURCE_OBJECT, {
        where: { id: String(requestId) },
        fields: ['id', 'process_name'],
        limit: 1,
        context: { isSystem: true, ...(transaction != null ? { transaction } : {}) },
      });
      const row: any = Array.isArray(rows) ? rows[0] : undefined;
      return flowNameOfProcess(row?.process_name) ?? null;
    } catch {
      // The entry is still written, in its stored label only.
      return null;
    }
  };

  engine.registerHook('afterInsert', async (ctx: any) => {
    const action = ctx?.result as Record<string, unknown> | undefined;
    if (!action || typeof action !== 'object') return;
    // No activity stream on this deployment (no plugin-audit): nothing to write.
    if (!has(ACTIVITY_OBJECT, 'type')) return;
    if (!approvalActivityMessage(text(action.action) ?? '', null)) return;
    // [L1 N2] An object that opts out of its timeline gets no entry, as the CRUD mirror writes none.
    const governed = text(action.object_name);
    if (!governed || objectMutesActivities(engine, governed)) return;
    const actorId = text(action.actor_id);
    const row = approvalActivityRow(
      action,
      actorId ? await actorOf(actorId) : { name: null, avatarUrl: null },
      await flowOf(action.request_id, ctx?.transaction),
    );
    if (!row) return;
    const organizationId = text(action.organization_id);
    if (organizationId && has(ACTIVITY_OBJECT, 'organization_id')) row.organization_id = organizationId;
    try {
      await engine.insert(ACTIVITY_OBJECT, row, {
        context: {
          isSystem: true,
          ...(organizationId ? { tenantId: organizationId } : {}),
          ...(ctx?.transaction != null ? { transaction: ctx.transaction } : {}),
        },
      });
    } catch (err: any) {
      if (reported) return;
      reported = true;
      logger?.error?.(
        '[approvals] an approval step was recorded but its entry on the record\'s activity stream was not written — '
          + 'the approval itself stands and the approvals tab shows it, but the record\'s activity will keep looking '
          + 'complete without it; later failures are not logged again. Check that sys_activity (plugin-audit) is '
          + 'provisioned and writable on this datasource.',
        err instanceof Error ? err : undefined,
        { action: action.action, request: action.request_id, error: err?.message ?? String(err) },
      );
    }
  }, { object: APPROVAL_ACTION_OBJECT, packageId: APPROVAL_ACTIVITY_HOOK_PACKAGE, priority: 100 });
}

/** Whether `object` declares `enable.activities: false` (the spec default is on). */
function objectMutesActivities(engine: ApprovalActivityEngine, object: string): boolean {
  try {
    const def: any = engine.getSchema?.(object);
    return def?.enable?.activities === false;
  } catch {
    return false;
  }
}

/**
 * The conjunct that keeps every non-approval row and, of the approval rows,
 * those whose request is in `visible`; `null` (every request in scope) adds
 * none.
 */
export function approvalActivityVisibilityFilter(
  visible: ReadonlySet<string> | null,
): Readonly<Record<string, unknown>> | null {
  if (visible === null) return null;
  const notApproval = [
    { source_object: null },
    { source_object: { $ne: APPROVAL_ACTIVITY_SOURCE_OBJECT } },
  ];
  if (visible.size === 0) return { $or: notApproval };
  const ids = [...visible];
  return { $or: [...notApproval, { source_id: ids.length === 1 ? ids[0] : { $in: ids } }] };
}

/**
 * Bind the read gate on `sys_activity` that serves an approval entry only to a
 * caller the approvals door serves its request (see the header).
 */
export function bindApprovalActivityReadGate(
  engine: MiddlewareEngine,
  source: RequestVisibilitySource,
  logger?: Logger,
): void {
  engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
    const ast = opCtx?.ast as { where?: unknown } | undefined;
    const context = opCtx?.context;
    if (!REQUEST_READ_OPS.has(opCtx?.operation) || !ast || !context) return next();
    let filter: Readonly<Record<string, unknown>> | null;
    try {
      const object = pinnedEquality(ast.where, 'object_name');
      const recordId = pinnedEquality(ast.where, 'record_id');
      const target = object !== null && recordId !== null ? { object, recordId } : undefined;
      filter = approvalActivityVisibilityFilter(await source.visibleRequestIdsFor(context, target));
    } catch (err: any) {
      logger?.warn?.(
        '[approvals] activity read gate could not resolve which approval requests the caller may see — '
          + 'the read is served without its approval entries (fail closed)',
        { operation: opCtx.operation, error: err?.message ?? String(err) },
      );
      filter = approvalActivityVisibilityFilter(new Set());
    }
    if (filter) ast.where = ast.where ? { $and: [ast.where, filter] } : filter;
    return next();
  }, { object: ACTIVITY_OBJECT });
}

/**
 * The columns {@link bindApprovalActivityLocale} recognises an approval entry
 * by, and [#40399] the columns a `restore` entry's fields are resolved and
 * narrowed by (the request, the governed object), borrowed for a read that
 * projects without them.
 */
const RECOGNITION_COLUMNS = ['type', 'source_object', 'metadata', 'object_name', 'source_id'] as const;

/** A stored `metadata` value: a JSON object, or `null` for anything else. */
function metadataOf(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** An approval entry's metadata, or `null` for any other row. */
function approvalMetadataOf(row: Record<string, unknown>): Record<string, unknown> | null {
  if (row.type !== APPROVAL_ACTIVITY_TYPE || row.source_object !== APPROVAL_ACTIVITY_SOURCE_OBJECT) return null;
  const metadata = metadataOf(row.metadata);
  return metadata && metadata.kind === APPROVAL_ACTIVITY_KIND ? metadata : null;
}

/** Whether an approval entry's metadata is a `restore` that ended as its line says: it put fields back. */
function putBackEntry(metadata: Record<string, unknown>): boolean {
  return metadata.action === RESTORE_ACTION_KIND && metadata.variant === undefined && metadata.refused !== true;
}

/** The engine members a read resolves the fields a `restore` entry put back with. */
export interface RestoredFieldsEngine {
  find?(object: string, query: Record<string, unknown>): Promise<unknown>;
  /** An `internal: true` column by record id, which no `find` serves (`ObjectQL#resolveInternalField`). */
  resolveInternalField?(object: string, recordIds: readonly string[], field: string): Promise<Map<string, unknown>>;
}

/**
 * [ADR-0019 amendment R5, #40399] The fields each request's restore put back,
 * by name, keyed by request id: the request's one `restore` row on the trail
 * (a request holds at most one), its `restore_outcome` read by id through
 * `resolveInternalField`, the column no `find` serves. A request with no such
 * row, or more than one, is absent; an engine without either member, or a
 * read that fails, answers no request (logged): no field is named from it.
 */
export async function restoredFieldsByRequest(
  engine: RestoredFieldsEngine,
  requestIds: readonly string[],
  logger?: Logger,
): Promise<Map<string, string[]>> {
  const answer = new Map<string, string[]>();
  const ids = [...new Set(requestIds)];
  if (ids.length === 0 || typeof engine.find !== 'function' || typeof engine.resolveInternalField !== 'function') return answer;
  try {
    const rows = await engine.find(APPROVAL_ACTION_OBJECT, {
      where: { request_id: { $in: ids }, action: RESTORE_ACTION_KIND },
      fields: ['id', 'request_id'],
      context: { isSystem: true },
    });
    const byRequest = new Map<string, string[]>();
    for (const row of Array.isArray(rows) ? rows : []) {
      const id = row?.id == null ? null : String(row.id);
      const request = row?.request_id == null ? null : String(row.request_id);
      if (!id || !request) continue;
      byRequest.set(request, [...(byRequest.get(request) ?? []), id]);
    }
    const actionOf = new Map<string, string>();
    for (const [request, actions] of byRequest) if (actions.length === 1) actionOf.set(request, actions[0]);
    if (actionOf.size === 0) return answer;
    const stored = await engine.resolveInternalField(APPROVAL_ACTION_OBJECT, [...actionOf.values()], RESTORE_OUTCOME_COLUMN);
    for (const [request, action] of actionOf) answer.set(request, restoredFieldNames(stored.get(action)));
  } catch (err: any) {
    logger?.warn?.('[approvals] the fields a restore put back could not be read: its activity entry names none', {
      requests: ids.length, error: err?.message ?? String(err),
    });
    return new Map();
  }
  return answer;
}

/**
 * [ADR-0019 amendment R5, #40399] Serve, in place, the fields a `restore`
 * entry put back (`restored`, {@link restoredFieldsByRequest}) narrowed to
 * `readable` (the field list of the reader's answer for the governed object,
 * {@link resolveReadableSnapshotFields} through `fieldListOf`), and answer the
 * names kept. The approvals door's rule for the same fields
 * (`servedRestoreFields`): a reader with no field list (`undefined`) is named
 * no field. Where none is kept,
 * the served metadata has no `restored_fields` member; a member the row
 * arrived with is never served as it came. The metadata keeps its stored
 * form (a JSON string, or an object). Any other row is left as it is.
 */
export function narrowRestoredFields(
  row: Record<string, unknown>,
  restored: readonly string[],
  readable: readonly string[] | undefined,
): string[] {
  const metadata = approvalMetadataOf(row);
  if (!metadata) return [];
  const allowed = new Set(readable ?? []);
  const kept = [...new Set(restored)].filter((field) => allowed.has(field));
  if (kept.length === 0 && !(RESTORED_FIELDS_MEMBER in metadata)) return [];
  const { [RESTORED_FIELDS_MEMBER]: _arrived, ...rest } = metadata;
  const served = kept.length > 0 ? { ...rest, [RESTORED_FIELDS_MEMBER]: kept } : rest;
  row.metadata = typeof row.metadata === 'string' ? JSON.stringify(served) : served;
  return kept;
}

/**
 * Overlay an approval entry's served `summary` with its line in the reader's
 * language, in place: the step's catalog sentence through `labels`, its
 * `{{step}}` the step's label as the approvals door reads it, else the stored
 * label. [#40399] `fields` are the labels of the fields a `restore` entry
 * names to THIS reader ({@link narrowRestoredFields}, then
 * {@link restoredFieldLabelsFor}), joined by the pack's separator; none, the
 * line names no field. Any other row, a row served without a `summary`, and a
 * sentence the reader's pack does not hold keep what they carry.
 */
export function localizeApprovalActivityRow(
  row: Record<string, unknown>,
  labels: ReaderLabels,
  fields: readonly string[] = [],
): void {
  if (typeof row.summary !== 'string' || !row.summary) return;
  const metadata = approvalMetadataOf(row);
  if (!metadata) return;
  const flow = text(metadata.flow_name);
  const node = text(metadata.step_name);
  const step = (flow && node ? labels.stepLabel(flow, node) : undefined) ?? text(metadata.step_label);
  const variant = typeof metadata.variant === 'string' && ACTIVITY_VARIANTS.has(metadata.variant)
    ? (metadata.variant as ApprovalActivityVariant)
    : metadata.refused === true;
  const kind = text(metadata.action) ?? '';
  const named = APPROVAL_ACTIVITY_STEPS[kind as ApprovalActionKind]?.named;
  const separator = named && fields.length > 1
    ? labels.sentence(approvalMessageKey(named.separator), {}) ?? enMessages[named.separator]
    : '';
  const message = approvalActivityMessage(kind, step, variant, fields.join(separator));
  if (!message) return;
  const line = labels.sentence(approvalMessageKey(message.id), message.params);
  if (line) row.summary = line.slice(0, SUMMARY_MAX);
}

/** What a field's label is translated with: the bundle and the metadata route's `ResolveOptions`. */
interface FieldLabelTranslation {
  bundle: TranslationBundle | undefined;
  options: ResolveOptions;
}

/**
 * [#40399] The bundle and options `GET /meta/object` translates an object's
 * fields with, for a reader in `locale` (already negotiated): the glue
 * `reader-locale-labels.ts` builds around `translateObject` for the object's
 * own label, restated here for the field's (that module exposes the object's
 * label only). `undefined` for a service that cannot hand its translations
 * over.
 */
function fieldLabelTranslation(service: ReaderLabelI18n, locale: string): FieldLabelTranslation | undefined {
  if (typeof service.getLocales !== 'function' || typeof service.getTranslations !== 'function') return undefined;
  const bundle: Record<string, unknown> = {};
  for (const code of service.getLocales()) {
    const data = service.getTranslations(code);
    if (data && typeof data === 'object') bundle[code] = data;
  }
  const fallback = typeof service.getFallbackLocale === 'function' ? service.getFallbackLocale() : undefined;
  const source = typeof service.getSourceLocale === 'function' ? service.getSourceLocale() : undefined;
  const authored = typeof source === 'string' && source.length > 0
    ? source
    : typeof service.getDefaultLocale === 'function' ? service.getDefaultLocale() : undefined;
  const options: ResolveOptions = {
    locale,
    ...(typeof fallback === 'string' && fallback.length > 0 ? { fallbackChain: [fallback] } : {}),
    ...(typeof authored === 'string' && authored.length > 0 ? { defaultLocale: authored } : {}),
  };
  return { bundle: Object.keys(bundle).length > 0 ? (bundle as TranslationBundle) : undefined, options };
}

/** One field of an object's served definition, `undefined` when it serves none by that name. */
function servedFieldDef(objects: ReaderObjectSource | undefined, object: string, field: string): Record<string, unknown> | undefined {
  try {
    const fields = (objects?.getSchema?.(object) as { fields?: unknown } | undefined)?.fields;
    const def = Array.isArray(fields)
      ? fields.find((f: any) => f && typeof f === 'object' && f.name === field)
      : fields && typeof fields === 'object' ? (fields as Record<string, unknown>)[field] : undefined;
    return def && typeof def === 'object' ? (def as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** The object's packaged base (`ReaderObjectSource.registry`), `undefined` when none is known. */
function packagedBaseOf(objects: ReaderObjectSource | undefined, object: string): unknown {
  const registry = objects?.registry as { getPackagedObjectBase?: (name: string) => unknown } | undefined;
  if (!registry || typeof registry.getPackagedObjectBase !== 'function') return undefined;
  try {
    const base = registry.getPackagedObjectBase(object);
    return base && typeof base === 'object' ? base : undefined;
  } catch {
    return undefined;
  }
}

/**
 * [ADR-0019 amendment R5, #40399] The label a reader whose locale is
 * `requested` reads a field by, as `GET /meta/object` serves the object's
 * fields: `translateObject` over the field's served definition, with the
 * object's packaged base, the negotiated locale ({@link negotiatedReaderLocale})
 * and the declared fallback and authored locales. Where nothing translates
 * it, its authored label; where the object serves no such field, its name.
 * Memoised for the life of the returned function, which is one read; a
 * misbehaving service or registry never fails the read.
 */
export function restoredFieldLabelsFor(
  service: ReaderLabelI18n | undefined,
  requested: string | undefined,
  objects: ReaderObjectSource | undefined,
): (object: string, field: string) => string {
  let translation: { value: FieldLabelTranslation | undefined } | undefined;
  const seen = new Map<string, string>();
  return (object, field) => {
    const key = `${object}.${field}`;
    const known = seen.get(key);
    if (known !== undefined) return known;
    const def = servedFieldDef(objects, object, field);
    let label = text(def?.label) ?? field;
    if (def && service && typeof requested === 'string' && requested.length > 0) {
      try {
        translation ??= { value: fieldLabelTranslation(service, negotiatedReaderLocale(service, requested)) };
        if (translation.value) {
          const { bundle, options } = translation.value;
          const packagedBase = packagedBaseOf(objects, object);
          const doc: ObjectLike = { name: object, fields: { [field]: def } };
          const out = translateObject(doc, bundle, { ...options, ...(packagedBase !== undefined ? { packagedBase } : {}) });
          label = text((out.fields as Record<string, { label?: unknown }> | undefined)?.[field]?.label) ?? label;
        }
      } catch {
        // The authored label stands.
      }
    }
    seen.set(key, label);
    return label;
  };
}

/**
 * Bind the middleware that serves an approval entry's line in the reader's
 * language (see the header). `getI18n` is resolved on each read: the `i18n`
 * service is another plugin's and may start after this one. A read that
 * projects `summary` or `metadata` without the columns an entry is recognised
 * by borrows them for the read and takes them off every row before the rows
 * go back.
 *
 * [ADR-0019 amendment R5, #40399] A `restore` entry's fields are resolved at
 * read time from the restore's own outcome ({@link restoredFieldsByRequest},
 * once per read) and served to a non-system reader narrowed to the fields
 * that reader may read (`fieldVisibility`, the approvals door's
 * field-visibility source, asked once per governed object per read, failing
 * closed), in its metadata and, for a reader with a locale, by label in its
 * line. With no source, no field is named.
 */
export function bindApprovalActivityLocale(
  engine: MiddlewareEngine & ReaderObjectSource & RestoredFieldsEngine,
  getI18n: () => ReaderLabelI18n | undefined,
  logger?: Logger,
  fieldVisibility?: () => FieldVisibilitySource | undefined,
): void {
  engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
    if (opCtx?.operation !== 'find' && opCtx?.operation !== 'findOne') return next();
    const context = opCtx?.context;
    if (!context || context.isSystem) return next();
    let i18n: ReaderLabelI18n | undefined;
    let labels: ReaderLabels | undefined;
    try {
      i18n = getI18n();
      labels = readerLabelsFor(i18n, context.locale);
    } catch {
      // The i18n service is optional and late-bound: the stored line stands.
      labels = undefined;
    }
    const fields: unknown = opCtx.ast?.fields;
    const projected = Array.isArray(fields) && fields.length > 0 ? (fields as unknown[]) : undefined;
    // A projection that serves neither the metadata nor (to a reader with a locale) the line is left alone.
    if (projected && !projected.includes('metadata') && !(labels && projected.includes('summary'))) return next();
    const borrowed = projected ? RECOGNITION_COLUMNS.filter((column) => !projected.includes(column)) : [];
    if (projected && borrowed.length > 0) opCtx.ast.fields = [...projected, ...borrowed];
    await next();
    const result = opCtx.result;
    const rows: unknown[] = Array.isArray(result) ? result : result ? [result] : [];
    const entries = rows.filter((row): row is Record<string, unknown> => !!row && typeof row === 'object');
    // [#40399] The fields each `restore` entry put back, from the restore's own outcome, once per read.
    const requests: string[] = [];
    for (const entry of entries) {
      const metadata = approvalMetadataOf(entry);
      const request = text(entry.source_id);
      if (metadata && putBackEntry(metadata) && request) requests.push(request);
    }
    const restoredOf = requests.length > 0 ? await restoredFieldsByRequest(engine, requests, logger) : new Map<string, string[]>();
    // [#40399] The reader's field answer, once per governed object of this read.
    const readable = new Map<string, readonly string[] | undefined>();
    const fieldLabel = labels ? restoredFieldLabelsFor(i18n, context.locale, engine) : undefined;
    for (const entry of entries) {
      try {
        const metadata = approvalMetadataOf(entry);
        let named: string[] = [];
        if (metadata && metadata.action === RESTORE_ACTION_KIND) {
          const restored = putBackEntry(metadata) ? restoredOf.get(text(entry.source_id) ?? '') ?? [] : [];
          const object = text(entry.object_name) ?? '';
          if (restored.length > 0 && !readable.has(object)) {
            readable.set(object, fieldListOf(await resolveReadableSnapshotFields(
              fieldVisibility?.(), object, context, logger,
            )));
          }
          named = narrowRestoredFields(entry, restored, readable.get(object));
          if (fieldLabel) named = named.map((field) => fieldLabel(object, field));
        }
        if (labels) localizeApprovalActivityRow(entry, labels, named);
      } catch (err: any) {
        // Fail closed: a row whose fields could not be narrowed names none.
        try { narrowRestoredFields(entry, [], []); } catch { /* metadata unreadable: nothing is named from it */ }
        logger?.warn('[approvals] activity entry locale middleware failed — the stored line is served', {
          error: err?.message ?? String(err),
        });
      }
      for (const column of borrowed) delete entry[column];
    }
  }, { object: ACTIVITY_OBJECT });
}
