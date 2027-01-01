/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The ONE record-delete core — the confirm question and the delete itself —
 * that every host's list Delete binds to (objectui#10383).
 *
 * ## Why this lives here, and why there is only one
 *
 * The console's object list deleted through `useObjectActions` (`app-shell`):
 * the confirm question, the single delete with its ADR-0094 detection, the bulk
 * delete and their toasts were written inline in that hook. The registered
 * `object-view` renderer (`plugin-view`) had no delete at all — its grid
 * handlers only refreshed — and the first repair COPIED those steps into a
 * second flow. The copy already diverged on consent: it asked every row the
 * plain "delete this record?" question, while the console asked a package-owned
 * permission set the reset question (that question went with the catalog
 * objects, ADR-0131). One operation with two
 * implementations drifts on exactly the part that matters, so the rule is: the
 * side with the governance keeps it, the other side re-binds to it, and there
 * is one copy. This module is that copy, and both hosts call it.
 *
 * `@object-ui/core` is the lowest package both hosts already depend on. The
 * host-specific pieces are INJECTED — the translator, the toast sink, the data
 * source and the refresh — so this package gains no i18n or toast dependency.
 * The host keeps its own confirm UI (`app-shell` hands the copy to the console's
 * confirm handler; `plugin-view` renders it in its own AlertDialog); the COPY —
 * title, body and confirm-button label — comes from
 * {@link recordDelete}.confirmCopy, whose body for one record is
 * {@link recordDelete}.confirmText.
 *
 * ## The confirmation names what it deletes (objectui#11695)
 *
 * A generic "Confirm Action" / "Continue" dialog never said WHICH record was
 * about to go, nor that the click is a delete. The title names the record by
 * the ONE ADR-0079 display-name resolver ({@link getRecordDisplayName}, the
 * resolver the record header and lookups use), and the object label — or, for
 * a batch, the count. The confirm button reads as the deletion it is; every
 * host paints it in the destructive button style.
 *
 * ## Whether the delete can be undone depends on the object (ADR-0148)
 *
 * A by-id delete of a business record goes to the recycle bin: its answer
 * carries `recycleBinEntryId`, and restoring that entry writes the record
 * back under its original id. A platform object (`sys_`, `cloud_`, `ai_`, the
 * spec's `hasPlatformObjectPrefix`) never enters the bin, so its body says
 * the delete cannot be undone, as it always has (objectstack#27823). Before
 * the delete the console cannot know whether the server composes a bin, so a
 * business object's body asks the question alone: it promises neither
 * permanence nor recovery, and the toast says what happened afterwards.
 *
 * The success toast names the deleted record by the same resolver
 * ({@link recordDelete}.successText), the counterpart of the record-save
 * toasts; a record with nothing nameable keeps the object-label toast.
 *
 * The toast is where a person learns the record was kept (ADR-0148 D4): a
 * one-record delete always asks for the entry id, and when the answer carries
 * one the toast says the record went to the recycle bin
 * ({@link recycledText}), for every caller. An answer with none
 * (a platform object, a composition with no recycle bin, an adapter whose
 * backend has none) keeps the plain toast, byte for byte: absent means nothing
 * was kept. The toast names no restore-until date, which the answer does not
 * carry. When the delete wrote an entry AND the host passed `restore` (it does
 * only for a caller holding `allowRestoreOwnDeleted` on the object, the spec's
 * `objectPermissionGrants`), the toast also carries an Undo action that
 * restores that entry: a restore, never a re-create. When the host passed
 * `openRecycleBin` the same toast carries a second button that opens the bin,
 * so the way back outlives the toast's own Undo (objectstack#47369). A batch
 * keeps its summary toast with neither.
 *
 * ## The confirmation names what the delete cascades into (objectstack#28472)
 *
 * A delete can also delete child records (a `master_detail` child, a relation
 * declared `deleteBehavior: 'cascade'`). The platform serves which objects, by
 * name, beside the object read (`cascadeDeleteObjects`, carried to the client
 * by `attachCascadeDeleteObjects`); the host resolves those names to labels in
 * the user's language and hands them in as `cascadeLabels`, and the body gains
 * one sentence naming them. No labels (an empty or absent served list) adds
 * nothing, so the body is today's. ⛔ Nothing here derives the cascade itself.
 *
 * ## …and the references it clears (objectstack#47369)
 *
 * Records that stay can point at the deleted one, and the delete empties that
 * field. The host hands in what `describeDeleteClears` answered as `clears`,
 * and the body gains one sentence: for one record, each object and field with
 * how many records hold it, and a second sentence saying that a count is of
 * the records the caller can see; for a batch, the objects alone; and one
 * sentence naming none when there are too many to list.
 *
 * ## The result shape is the action runner's, on purpose
 *
 * `run` returns what a registered `delete` handler returns, because the console
 * registers it as exactly that. The toasts here are the AUTHORITATIVE feedback,
 * so every path returns WITHOUT an `error` key (and success returns `silent`) —
 * otherwise the runner's post-execution hook, which has its own toast handler,
 * would toast the same outcome a second time. The single exception is a
 * request with no record id at all, which toasts nothing here and returns the
 * `error` for the runner to report.
 *
 * Record ids are forwarded exactly as the caller supplied them; nothing here
 * converts them.
 */

import { hasPlatformObjectPrefix } from '@objectstack/spec/browser-safe';
import type { ActionResult } from './ActionRunner.js';
import { getRecordDisplayName } from '../utils/record-title.js';
import { declaredUserMessage } from '../utils/declared-user-message.js';
import { isExternalWriteRefusal } from '../utils/external-write-refusal.js';
import { serverFaultMessage } from '../utils/server-fault.js';
import type { DeleteClears } from '../utils/cleared-references.js';
import { recycleBinRestoreRefusalText, type RecycleBinRefusalLabels } from './recycleBinRestore.js';
import { refusalToast } from './standingRefusals.js';

/** The `en` pack's `form.readOnlyExternalSource`, for a host with no translation. */
const READ_ONLY_EXTERNAL_SOURCE_EN =
  'This table is read-only. Its records come from an external data source that does not accept changes.';

type Row = Record<string, unknown>;

/** Translate a key — the host's `t`, injected so core takes no i18n dependency. */
type Translate = (key: string, options?: Record<string, unknown>) => string;

/** Everything `run` needs from its host. `confirmText` needs only the first two. */
interface RecordDeleteDeps {
  objectName: string;
  t: Translate;
  /** The object's display label, used by the toasts. */
  label: string;
  /** The object definition, so the success toast's name follows its declared `nameField`. */
  objectDef?: unknown;
  dataSource: {
    delete(
      resource: string,
      id: string,
      opts?: { onRecycleBinEntry?: (entryId: string) => void },
    ): Promise<unknown>;
  };
  /** The host's toast sink (sonner's `toast` in both hosts today). */
  toast: {
    success(message: string, data?: RecordDeleteToastData): unknown;
    error(message: string, data?: { description?: string; duration?: number }): unknown;
    /**
     * Takes a toast off the screen by the id `error` answered. With it a refused
     * delete or restore stays until the person closes it or runs it again
     * (`refusalToast`, objectstack#46108); without it, the toast's own time.
     */
    dismiss?(id?: string | number): unknown;
  };
  /** Re-read the list after a delete, and after an undo. */
  onRefresh?: () => void;
  /**
   * Restore the recycle-bin entry a delete wrote (ADR-0148) — the host's
   * `dataSource.restoreRecycleBinEntry` bound to the object. Pass it ONLY when
   * the caller may restore its own deletes on the object
   * (`objectPermissionGrants(perm, 'allowRestoreOwnDeleted')`): without it no
   * Undo is offered. The entry id is asked for either way; the toast says the
   * record went to the recycle bin whenever one arrives.
   */
  restore?: (entryId: string) => Promise<unknown>;
  /**
   * Open the object's recycle bin (objectstack#47369). Pass it ONLY when the
   * caller can open that page and manages the object's bin: a page that lists
   * nothing for them is no way back. Offered on the toast of a delete that
   * wrote a recycle-bin entry, and on no other.
   */
  openRecycleBin?: () => void;
  /** Labels for a refused restore's sentence; each falls back to the machine name. */
  refusalLabels?: RecycleBinRefusalLabels;
  /**
   * Remove ONE row through the object's owner's delete door instead of the
   * data door (objectstack#40996) — the host's door call bound to the object
   * (`client.work.tasks.delete` for `sys_task`). Pass it ONLY when the caller
   * holds no `delete` grant on the object and the surface offered the Delete
   * on rows the caller owns (`resolveOwnRowDelete` in `../utils/affordanceGrants`):
   * then every row of the request, one or several, is removed through it, the
   * door refusing any row the caller does not own with its own sentence. A
   * door removal is permanent, so no recycle-bin entry is asked for.
   */
  deleteOwn?: (id: string) => Promise<unknown>;
}

/** A button a delete toast carries (sonner's `action` / `cancel` shape). */
export interface RecordDeleteToastAction {
  label: string;
  onClick: () => void;
}

/**
 * What a success toast carries beside its message: a delete's buttons (Undo,
 * and the one that opens the recycle bin), or a restore's second line.
 */
export interface RecordDeleteToastData {
  /** The fields a restore brought back without a deleted record (objectstack#47088). */
  description?: string;
  action?: RecordDeleteToastAction;
  /** Sonner's second button; pressing it closes the toast, as Undo does. */
  cancel?: RecordDeleteToastAction;
}

/**
 * The request, in the action runner's `delete` shape — the console registers
 * `run` as its `delete` handler, so the runner's action arrives here verbatim:
 * `params.records` (several), `params.recordId` + optional `params.record`
 * (one), and the legacy top-level `recordId`.
 */
interface RecordDeleteRequest {
  params?: { records?: unknown; recordId?: unknown; record?: Row | null };
  recordId?: unknown;
}

/**
 * The copy of a delete confirmation — everything a host's confirm dialog shows,
 * from {@link recordDelete}.confirmCopy (objectui#11695).
 */
export interface RecordDeleteConfirmCopy {
  /** The dialog title: names the record and its object, or the batch size. */
  title: string;
  /** The dialog body: the delete question, or the batch question. */
  message: string;
  /** The confirm button's label: a deletion verb, painted destructive by the host. */
  confirmText: string;
}

/**
 * What a delete confirmation is about: ONE record (its row — at least its
 * `id`, so a nameless row still reads by the resolver's `Record #id` floor) or
 * a batch (how many).
 */
export type RecordDeleteConfirmTarget = { record: Row | null | undefined } | { count: number };

/** The sentences a confirmation adds for the references a delete clears, or `''`. */
function clearsText(t: Translate, clears: DeleteClears | undefined, batch: boolean): string {
  if (!clears || clears.length === 0) return '';
  if (clears === 'many') return ` ${t('objectActions.deleteClearsMany')}`;
  if (batch) {
    const objects = [...new Set(clears.map((entry) => entry.object))].join(', ');
    return ` ${t('objectActions.bulkDeleteClears', { objects })}`;
  }
  const references = clears
    .map(({ object, field, total }) => (total === undefined
      ? t('objectActions.deleteClearsEntry', { object, field })
      : t('objectActions.deleteClearsEntryCounted', { object, field, total })))
    .join(', ');
  const counted = clears.some((entry) => entry.total !== undefined)
    ? ` ${t('objectActions.deleteClearsCountNote')}`
    : '';
  return ` ${t('objectActions.deleteClears', { references })}${counted}`;
}

/**
 * The record's display name for a toast, or `''`: the resolver's floor
 * (`Record #<id>`, or empty for an id-less row) is not a name.
 */
function nameOf(objectDef: unknown, record: Row | null | undefined): string {
  const resolved = record ? getRecordDisplayName(objectDef, record, { fallback: '' }) : '';
  const id = record?.id ?? record?._id;
  return resolved && !(id !== null && id !== undefined && resolved === `Record #${id}`) ? resolved : '';
}

/**
 * The success toast for ONE deleted record whose delete wrote a recycle-bin
 * entry: it says the record went to the recycle bin, named as
 * {@link recordDelete}.successText names it. It names no restore-until date:
 * the delete's answer carries none.
 */
function recycledText(
  deps: Pick<RecordDeleteDeps, 't' | 'label' | 'objectDef'>,
  record: Row | null | undefined,
): string {
  const { t, label } = deps;
  const name = nameOf(deps.objectDef, record);
  return name
    ? t('objectActions.movedToRecycleBinNamed', {
        label,
        name,
        defaultValue: '{{label}} "{{name}}" moved to the recycle bin',
      })
    : t('objectActions.movedToRecycleBin', { label, defaultValue: '{{label}} moved to the recycle bin' });
}

/**
 * The sentence naming the fields a restore brought back without a deleted
 * record (objectstack#47088), or `undefined` when the restore's answer names
 * none. A field several rows lost is named once.
 */
function emptiedText(t: Translate, report: unknown, labels: RecycleBinRefusalLabels = {}): string | undefined {
  const emptied = (report as { emptied?: unknown } | null | undefined)?.emptied;
  if (!Array.isArray(emptied)) return undefined;
  const fields = new Set<string>();
  for (const { object, field } of emptied as Array<{ object?: unknown; field?: unknown }>) {
    if (typeof object !== 'string' || typeof field !== 'string') continue;
    fields.add(t('objectActions.deleteClearsEntry', {
      object: labels.objectLabel?.(object) || object,
      field: labels.fieldLabel?.(object, field) || field,
    }));
  }
  return fields.size > 0 ? t('objectActions.restoredEmptied', { fields: [...fields].join(', ') }) : undefined;
}

/**
 * The text a refused delete gives the user, one record or one row of a batch:
 * the words the server marked for them ({@link declaredUserMessage}) when the
 * refusal carries some; else a delete the object's external datasource does not
 * admit (ADR-0015, `EXTERNAL_WRITE_FORBIDDEN`) says the table is read-only, not
 * the gate's diagnostic, which names datasource flags and machine names; else a
 * crash the server withheld reads as {@link serverFaultMessage}'s sentence; any
 * other error reads as its message.
 */
function refusalText(deps: Pick<RecordDeleteDeps, 't'>, err: unknown): string {
  const marked = declaredUserMessage(err);
  if (marked !== null) return marked.trim();
  if (isExternalWriteRefusal(err)) {
    return deps.t('form.readOnlyExternalSource', { defaultValue: READ_ONLY_EXTERNAL_SOURCE_EN });
  }
  const fault = serverFaultMessage(err, deps.t);
  if (fault !== null) return fault;
  const message = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return message.trim();
}

/** At most this many reasons are listed under a batch summary; the rest are counted. */
const MAX_REFUSAL_LINES = 3;
/** At most this many record names lead one reason's line; the rest are counted. */
const MAX_REFUSAL_NAMES = 3;

/**
 * The description under a batch summary that had refusals
 * (objectstack-ai/objectstack#37758): one line per distinct reason, in the
 * order the records were handed in, led by the names of the records it
 * refused (up to {@link MAX_REFUSAL_NAMES}, then `+N`). A reason whose records
 * have no name reads alone; the summary title already counts them. A refusal
 * with no message adds no line, so a batch that carries no reason at all keeps
 * the bare count, as before. No line carries a counted noun, so no locale needs
 * a plural family for it.
 */
function refusalSummary(
  deps: Pick<RecordDeleteDeps, 't' | 'objectDef'>,
  refused: Array<{ record: Row; err: unknown }>,
): string | undefined {
  const lines = bulkDeleteRefusalLines(deps, refused);
  return lines.length > 0 ? lines.join('\n') : undefined;
}

/**
 * The lines {@link refusalSummary} joins, for a surface that lays them out
 * itself — the related list's bulk delete outcome (objectstack-ai/objectstack#37816).
 * Empty when no refusal carried a reason: the caller keeps the bare count.
 * `err` is the rejection, or the reason's text itself (a batch call's named
 * error arrives as a string).
 */
export function bulkDeleteRefusalLines(
  deps: { t: Translate; objectDef?: unknown },
  refused: ReadonlyArray<{ record: Row; err: unknown }>,
): string[] {
  const groups = new Map<string, Row[]>();
  for (const { record, err } of refused) {
    const reason = refusalText(deps, err);
    if (!reason) continue;
    const rows = groups.get(reason);
    if (rows) rows.push(record);
    else groups.set(reason, [record]);
  }
  const lines: string[] = [];
  for (const [reason, rows] of groups) {
    if (lines.length === MAX_REFUSAL_LINES) break;
    const names = rows.map((row) => nameOf(deps.objectDef, row)).filter(Boolean);
    if (names.length === 0) {
      lines.push(reason);
      continue;
    }
    const shown = names.slice(0, MAX_REFUSAL_NAMES).join(', ');
    const unnamed = rows.length - Math.min(names.length, MAX_REFUSAL_NAMES);
    const who = unnamed > 0 ? `${shown} +${unnamed}` : shown;
    lines.push(
      deps.t('objectActions.bulkDeleteRefusedNamed', {
        names: who,
        reason,
        defaultValue: `${who}: ${reason}`,
      }),
    );
  }
  const rest = groups.size - lines.length;
  if (rest > 0) {
    lines.push(
      // `more`, not `count`: a `count` option sends i18next looking for a
      // plural family this noun-free sentence does not have.
      deps.t('objectActions.bulkDeleteMoreReasons', {
        more: rest,
        defaultValue: `And ${rest} more`,
      }),
    );
  }
  return lines;
}

/**
 * The record-delete core: `confirmText` is the question to ask before deleting
 * one record, `run` performs the delete (one record, or several settled
 * together) and reports it. See the module docblock for objectui#10383.
 */
export const recordDelete = Object.freeze({
  /**
   * The question to ask before deleting ONE record — the body of
   * {@link recordDelete}.confirmCopy.
   */
  confirmText(deps: Pick<RecordDeleteDeps, 't'> & { objectName?: string }): string {
    return recordDelete.entersRecycleBin(deps.objectName)
      ? deps.t('objectActions.deleteConfirmQuestion')
      : deps.t('objectActions.deleteConfirm');
  },

  /**
   * Whether a by-id delete of `objectName` can go to the recycle bin: every
   * object but a platform one (ADR-0148 D4, the engine's own predicate). An
   * absent name reads as a platform object, so the body keeps saying the
   * delete is permanent rather than dropping the sentence on a guess.
   */
  entersRecycleBin(objectName: string | undefined): boolean {
    return typeof objectName === 'string' && objectName !== '' && !hasPlatformObjectPrefix(objectName);
  },

  /**
   * The whole delete confirmation — title, body and confirm-button label — for
   * ONE record or a batch (objectui#11695). Every host's delete dialog shows
   * this copy, so the list's row Delete, its bulk Delete and the record page's
   * Delete say the same thing.
   *
   * One record: the title names it — the object label plus the record's
   * display name from {@link getRecordDisplayName}, reading `objectDef`'s
   * declared name field when the host has the definition — and the body is
   * {@link recordDelete}.confirmText. A batch: the title counts it. The confirm
   * button is the delete verb in both, which the host paints destructive.
   */
  confirmCopy(
    deps: Pick<RecordDeleteDeps, 'objectName' | 't' | 'label'> & {
      /** The object definition, so the name follows its declared `nameField`. */
      objectDef?: unknown;
      /**
       * The labels of the objects the delete cascades into, resolved by the
       * host from the served `cascadeDeleteObjects` (objectstack#28472). Empty
       * or absent adds nothing to the body.
       */
      cascadeLabels?: readonly string[];
      /** What the delete clears on records that stay (`describeDeleteClears`). Absent adds nothing. */
      clears?: DeleteClears;
    },
    target: RecordDeleteConfirmTarget,
  ): RecordDeleteConfirmCopy {
    const { t, label } = deps;
    const confirmText = t('objectActions.deleteConfirmButton');
    const cascade = deps.cascadeLabels && deps.cascadeLabels.length > 0
      ? ` ${t('objectActions.deleteCascade', { objects: deps.cascadeLabels.join(', ') })}`
      : '';
    const cleared = clearsText(t, deps.clears, 'count' in target);
    if ('count' in target) {
      return {
        title: t('objectActions.bulkDeleteConfirmTitle', { count: target.count, label }),
        message: `${t(
          recordDelete.entersRecycleBin(deps.objectName)
            ? 'console.objectView.bulkDeleteQuestion'
            : 'console.objectView.bulkDeleteConfirm',
          { count: target.count },
        )}${cascade}${cleared}`,
        confirmText,
      };
    }
    return {
      title: t('objectActions.deleteConfirmTitle', {
        label,
        name: getRecordDisplayName(deps.objectDef, target.record),
      }),
      message: `${recordDelete.confirmText(deps)}${cascade}${cleared}`,
      confirmText,
    };
  },

  /**
   * The success toast for ONE deleted record: the object label plus the
   * record's display name from {@link getRecordDisplayName}. The resolver's
   * floor (`Record #<id>`, or empty for an id-less row) is not a name, so such
   * a record reads by the object label alone.
   */
  successText(
    deps: Pick<RecordDeleteDeps, 't' | 'label' | 'objectDef'>,
    record: Row | null | undefined,
  ): string {
    const { t, label } = deps;
    const name = nameOf(deps.objectDef, record);
    return name ? t('objectActions.deletedNamed', { label, name }) : t('objectActions.deleteSuccess', { label });
  },

  /**
   * The success toast for ONE deleted record. With no recycle-bin entry it is
   * exactly {@link recordDelete}.successText — one argument, no action. With
   * one it is {@link recycledText}, plus an Undo action when the
   * host passed `restore` and a button that opens the recycle bin when it
   * passed `openRecycleBin`. `onRestored` runs after a successful undo (the
   * record page navigates back to the record).
   */
  successToast(
    deps: Pick<RecordDeleteDeps, 't' | 'label' | 'objectDef' | 'toast' | 'onRefresh' | 'restore' | 'openRecycleBin' | 'refusalLabels'>,
    record: Row | null | undefined,
    entryId: string | undefined,
    onRestored?: () => void,
  ): void {
    if (!entryId) {
      deps.toast.success(recordDelete.successText(deps, record));
      return;
    }
    const message = recycledText(deps, record);
    const { restore, openRecycleBin } = deps;
    if (!restore && !openRecycleBin) {
      deps.toast.success(message);
      return;
    }
    const data: RecordDeleteToastData = {};
    if (openRecycleBin) {
      data.cancel = {
        label: deps.t('objectActions.recycleBin', { defaultValue: 'Recycle bin' }),
        onClick: openRecycleBin,
      };
    }
    if (restore) {
      data.action = {
        label: deps.t('actions.undo'),
        onClick: () => {
          void recordDelete.undo({ ...deps, restore }, record, entryId).then((restored) => {
            if (restored) onRestored?.();
          });
        },
      };
    }
    deps.toast.success(message, data);
  },

  /**
   * Undo a delete: restore the entry it wrote (a restore, never a create),
   * refresh, and report. A refused restore toasts its reason in the user's
   * language ({@link recycleBinRestoreRefusalText}); a failure with no known
   * code keeps the server's message. A restore that took deleted records out of fields
   * says which ({@link emptiedText}). Resolves whether the record came back.
   */
  async undo(
    deps: Pick<RecordDeleteDeps, 't' | 'label' | 'objectDef' | 'toast' | 'onRefresh' | 'refusalLabels'> & {
      restore: (entryId: string) => Promise<unknown>;
    },
    record: Row | null | undefined,
    entryId: string,
  ): Promise<boolean> {
    const { t, label, toast } = deps;
    const refusal = refusalToast(toast, { name: 'restore', recordId: entryId });
    refusal.close();
    let report: unknown;
    try {
      report = await deps.restore(entryId);
    } catch (err) {
      refusal.raise(t('objectActions.restoreFailed', { label }), {
        description: recycleBinRestoreRefusalText(t, err, deps.refusalLabels) ?? (err as Error)?.message,
      });
      return false;
    }
    deps.onRefresh?.();
    const name = nameOf(deps.objectDef, record);
    const message = name ? t('objectActions.restoredNamed', { label, name }) : t('objectActions.restoreSuccess', { label });
    const description = emptiedText(t, report, deps.refusalLabels);
    if (description) toast.success(message, { description });
    else toast.success(message);
    return true;
  },

  /**
   * Delete, refresh and report. Several records (`params.records`, more than
   * one with an `id`) are deleted one call each and settled together, then the
   * list refreshes and ONE summary toast reports the batch. Otherwise one
   * record is deleted; on success the list refreshes and a success toast shows,
   * on failure an error toast carries the refusal's reason ({@link refusalText})
   * and the list is left as it is.
   */
  async run(deps: RecordDeleteDeps, request: RecordDeleteRequest): Promise<ActionResult> {
    const { objectName, t, label, dataSource, toast, onRefresh } = deps;
    const params = request.params;
    const records = Array.isArray(params?.records)
      ? (params.records as Row[]).filter((r) => r?.id != null)
      : null;

    // Bulk path — delete every record in parallel and report a summary.
    if (records && records.length > 1) {
      // One refusal per object: the next batch, whatever it selects, replaces it.
      const refusal = refusalToast(toast, { name: 'delete', objectName });
      refusal.close();
      for (const r of records) refusalToast(toast, { name: 'delete', objectName, recordId: r.id }).close();
      const results = await Promise.allSettled(
        records.map((r) => (deps.deleteOwn ? deps.deleteOwn(String(r.id)) : dataSource.delete(objectName, r.id as string))),
      );
      const refused = results.flatMap((r, i) =>
        r.status === 'rejected' ? [{ record: records[i], err: r.reason as unknown }] : [],
      );
      const failed = refused.length;
      const succeeded = results.length - failed;
      onRefresh?.();
      if (failed === 0) {
        toast.success(
          t('objectActions.bulkDeleteSuccess', {
            count: succeeded,
            label,
            defaultValue: `Deleted ${succeeded} ${label} records`,
          }),
        );
        // `silent`: the summary above is the feedback — without it the runner's
        // post-execution hook adds a second, generic success toast.
        return { success: true, reload: true, silent: true };
      }
      // objectstack-ai/objectstack#37758 — the counts alone told the user
      // nothing to act on; each refusal's own reason (the server's localized
      // sentence, e.g. a restrict delete's "referenced by N records") goes in
      // the description, grouped. A batch with no reason keeps the bare count.
      const description = refusalSummary(deps, refused);
      const summary = t('objectActions.bulkDeletePartial', {
        succeeded,
        failed,
        defaultValue: `${succeeded} deleted, ${failed} failed`,
      });
      refusal.raise(summary, description ? { description } : undefined);
      // The summary above is authoritative; returning WITHOUT `error` keeps the
      // runner from toasting the failure a second time.
      return { success: false };
    }

    const recordId =
      params?.recordId ?? params?.record?.id ?? records?.[0]?.id ?? request.recordId;
    const record = params?.record ?? records?.[0] ?? null;
    if (!recordId) return { success: false, error: t('objectActions.noRecordId') };
    const refusal = refusalToast(toast, { name: 'delete', objectName, recordId });
    refusal.close();

    try {
      // The entry id is asked for on every one-record delete: whether the
      // record was kept is the answer's fact, and the toast says so for every
      // caller. The callback changes nothing the adapter sends.
      let entryId: string | undefined;
      if (deps.deleteOwn) {
        // The owner's delete door (objectstack#40996): a platform row it
        // removes never enters the recycle bin, so there is no entry to ask for.
        await deps.deleteOwn(String(recordId));
      } else {
        await dataSource.delete(objectName, recordId as string, {
          onRecycleBinEntry: (id) => {
            entryId = id;
          },
        });
      }
      onRefresh?.();
      recordDelete.successToast(deps, record, entryId);
      return { success: true, reload: true, silent: true };
    } catch (err) {
      refusal.raise(t('objectActions.deleteFailed', { label }), { description: refusalText(deps, err) });
      // The toast above (label + the refusal's reason) is the feedback; returning
      // WITHOUT `error` keeps the runner from toasting the raw message again.
      return { success: false };
    }
  },
});
