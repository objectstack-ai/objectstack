/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * occSave — Optimistic Concurrency Control for the record edit forms.
 *
 * Every form variant (ObjectForm / ModalForm / DrawerForm / TabbedForm /
 * WizardForm) reads the record with `findOne` and later writes it
 * back with `dataSource.update`. Without a version token that write is
 * last-write-wins: two users editing the same record both get a 200 and the
 * later save silently erases the earlier one. The server already supports
 * conditional writes (`If-Match: <updated_at>` → `409 CONCURRENT_UPDATE`), and
 * the DataSource contract forwards it via `update(..., { ifMatch })` — the
 * forms were the only link in the chain not sending it.
 *
 * `useOccSave` centralises the guarded write:
 *   1. `update` is issued with `ifMatch` = the `updated_at` the form read —
 *      or, once this hook has itself saved that record, the version its last
 *      successful write returned (objectui#10565; see `versionToSend`).
 *   2. On `409 CONCURRENT_UPDATE` a dialog offers **Keep editing** (stay in
 *      the form, draft intact) or **Overwrite** (retry re-keyed to the
 *      server's `currentVersion` — "I know it changed, mine wins"). It names
 *      the fields the other save changed, when the 409 carries the record
 *      (objectstack#47371), and a host that can show the stored record again
 *      passes `onLoadTheirs`, which adds **Load their version**.
 *   3. A conflict that only a roll-up total brought about (a child was saved
 *      meanwhile) asks nothing: the save goes out again on the version the 409
 *      names (objectstack#48347, `computed-only-change.ts` in `@object-ui/core`).
 *
 * `saveBatchWithOcc` is the same guard for a host that saves a record with its
 * child rows as ONE cross-object batch (MasterDetailForm, LineItemsPanel, the
 * record page's edit state in `@object-ui/app-shell`): each update and
 * delete carries its record's version as `expectedVersion`, a stale one
 * refuses the whole batch with the same 409, and the same dialog decides
 * (objectstack#42729).
 *
 * Records without a string `updated_at` (older backends, objects without
 * timestamps) degrade gracefully: no token is sent and behaviour is unchanged.
 * The side-by-side comparison of values lives in the record page's inline
 * edit (`plugin-detail`'s ConcurrentUpdateDialog).
 */

import * as React from 'react';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  buttonVariants,
  cn,
} from '@object-ui/components';
import { AlertTriangle } from 'lucide-react';
import { createSafeTranslation, useDisplayLocale, useSafeFieldLabel } from '@object-ui/i18n';
import { declaredUserMessage } from '@object-ui/react';
import { formatDateTime, runBatchTransaction, toDisplayDate, versionPastMovedTotals, writePastMovedTotals } from '@object-ui/core';
import type { BatchTransactionOperation, BatchTransactionOptions } from '@object-ui/types';
import { isSameStoredValue, SERVER_OWNED_FIELD_NAMES } from './sanitize';

/** How many times, beyond once for each operation, one batch follows a total that moved before it asks. */
const TOTALS_FOLLOWED = 3;

// Localized strings for the conflict dialog. Falls back to English when no
// i18n provider is mounted (createSafeTranslation handles that).
const useOccTranslation = createSafeTranslation(
  {
    'form.conflictTitle': 'Save conflict',
    'form.conflictMessage':
      'This record was changed by someone else while you were editing. '
      + 'Overwriting will replace their changes with yours.',
    'form.conflictLatestVersion': 'Their save: {{time}}',
    'form.conflictTheirChanges': 'They changed: {{fields}}',
    'form.conflictLoadTheirs': 'Load their version',
    'form.conflictOverwrite': 'Overwrite',
    'validation.formInvalidJoiner': ', ',
    'form.keepEditing': 'Keep editing',
  },
  'form.conflictTitle',
);

/**
 * The OCC token for a record the form previously read: its `updated_at`.
 * Anything non-string (missing column, pre-OCC backend) yields `undefined`,
 * which downgrades the write to unguarded — exactly the old behaviour.
 */
export function occVersionOf(record: unknown): string | undefined {
  const v = (record as Record<string, unknown> | null | undefined)?.updated_at;
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/**
 * Duck-typed detection of the platform's 409 CONCURRENT_UPDATE, matching
 * `@object-ui/data-objectstack`'s `ConcurrentUpdateError` without depending on
 * that adapter (plugin-form is adapter-agnostic; a custom DataSource may throw
 * its own error object with the same wire `code`).
 */
export function isConcurrentUpdateError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as Record<string, unknown>;
  return e.code === 'CONCURRENT_UPDATE' || e.name === 'ConcurrentUpdateError';
}

/**
 * What a host-owned `submitHandler` returns when the user chose **Keep editing**
 * in the conflict dialog: nothing was written, and the form stays open with
 * its draft. `ObjectForm` skips its success path on it (no baseline advance,
 * no `onSuccess`), as it does for its own `cancelled` outcome.
 */
export const OCC_SAVE_KEPT_EDITING: unique symbol = Symbol.for('objectui.form.occSaveKeptEditing');

/**
 * The version a 409 CONCURRENT_UPDATE names, read where each producer puts
 * it: on the error itself (the adapter's typed `ConcurrentUpdateError`, the
 * single-record write) or in its `details` (the client's error for a refused
 * batch, whose bag is the 409 body). The same two places `declaredUserMessage`
 * reads the marking from.
 */
function conflictVersionOf(err: unknown): string | undefined {
  const e = err as { currentVersion?: unknown; details?: { currentVersion?: unknown } } | null;
  const v = e?.currentVersion ?? e?.details?.currentVersion;
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

/** The record a 409 CONCURRENT_UPDATE carries as it is stored now, in the places its version is read from. */
function conflictRecordOf(err: unknown): Record<string, unknown> | undefined {
  const e = err as { currentRecord?: unknown; details?: { currentRecord?: unknown } } | null;
  const record = e?.currentRecord ?? e?.details?.currentRecord;
  return record && typeof record === 'object' && !Array.isArray(record) ? (record as Record<string, unknown>) : undefined;
}

/** Field types whose value follows from other fields: their change is not something a person did. */
const DERIVED_TYPES: ReadonlySet<string> = new Set(['formula', 'summary', 'autonumber']);

/** A lookup's id, whether the read expanded it or not. */
function lookupId(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(lookupId);
  const id = value && typeof value === 'object' ? (value as { id?: unknown }).id : undefined;
  return id ?? value;
}

/**
 * The declared fields another save changed: those both records carry with
 * different values. A field only one of them carries (withheld from this
 * reader, or not read by the form) is not known to have changed.
 */
function fieldsChangedBetween(
  read: Record<string, unknown>,
  now: Record<string, unknown>,
  defs: Record<string, { type?: string; hidden?: boolean } | undefined>,
): string[] {
  return Object.keys(defs).filter((name) => {
    const def = defs[name];
    if (!def || def.hidden || SERVER_OWNED_FIELD_NAMES.has(name) || DERIVED_TYPES.has(def.type ?? '')) return false;
    return name in read && name in now && !isSameStoredValue(lookupId(read[name]), lookupId(now[name]));
  });
}

/** The object's field definitions, as the data source serves them. */
async function fieldsOf(dataSource: any, objectName: string): Promise<unknown> {
  return (await dataSource?.getObjectSchema?.(objectName))?.fields;
}

/** The operation a refused batch names (`failedOperation.index`), when it names one. */
function failedOperationIndexOf(err: unknown): number | undefined {
  const index = (err as { details?: { failedOperation?: { index?: unknown } } } | null)?.details?.failedOperation?.index;
  return typeof index === 'number' && Number.isInteger(index) && index >= 0 ? index : undefined;
}

/**
 * The operations a refused batch says are still written, as `{ index, result }`
 * (`details.committedOperations`). Only the client's non-atomic emulation
 * (`emulateBatchTransaction` in `@object-ui/core`) names any: a server batch
 * that refuses wrote nothing, and answers none.
 */
function committedOperationsOf(err: unknown): Array<{ index: number; result: unknown }> {
  const list = (err as { details?: { committedOperations?: unknown } } | null)?.details?.committedOperations;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (c): c is { index: number; result: unknown } =>
      !!c && typeof c === 'object' && Number.isInteger((c as { index?: unknown }).index) && (c as { index: number }).index >= 0,
  );
}

/** Best-effort id of a write's echo, as the emulation reads it for a `$ref`. */
function echoIdOf(rec: unknown): string | undefined {
  const r = rec as { id?: unknown; _id?: unknown; recordId?: unknown } | null | undefined;
  const id = r?.id ?? r?._id ?? r?.recordId;
  return id == null ? undefined : String(id);
}

/**
 * The operations still to send, each in its re-sent position: a top-level
 * `{ $ref: j }` to an operation that is already written becomes that write's
 * id, and one to an operation still pending points at its new position.
 */
function pendingOperations(
  guarded: BatchTransactionOperation[],
  pending: number[],
  committed: ReadonlyMap<number, unknown>,
): BatchTransactionOperation[] {
  if (committed.size === 0) return guarded;
  return pending.map((k) => {
    const op = guarded[k];
    if (!op.data) return op;
    const data: Record<string, any> = {};
    for (const [field, value] of Object.entries(op.data)) {
      const ref = value && typeof value === 'object' && !Array.isArray(value) ? (value as { $ref?: unknown }).$ref : undefined;
      if (typeof ref !== 'number') { data[field] = value; continue; }
      const id = committed.has(ref) ? echoIdOf(committed.get(ref)) : undefined;
      data[field] = id !== undefined ? id : (pending.includes(ref) ? { $ref: pending.indexOf(ref) } : value);
    }
    return { ...op, data };
  });
}

export type OccSaveOutcome =
  /** The write landed (guarded, or deliberately overwritten). */
  | { status: 'saved'; result: any }
  /**
   * A conflict, and nothing was written: the user chose to keep editing or to
   * load the other version, or the host had left the record by then and nobody
   * was asked.
   */
  | { status: 'cancelled' };

export interface OccSaveArgs {
  dataSource: any;
  objectName: string;
  recordId: string | number;
  payload: Record<string, any>;
  /**
   * The record as the form read it (`findOne` result) — supplies the
   * `updated_at` version token. Optional: without it the write is unguarded.
   * It decides WHETHER the write is guarded; after this hook's own save of
   * the same record it no longer decides WHICH version is sent (see
   * `versionToSend`).
   */
  baseRecord?: unknown;
  /**
   * Drops the user's input and shows the record as it is stored now. Offered
   * as **Load their version** in the conflict dialog; the save then ends as
   * `cancelled`. A host that cannot do so leaves it out.
   */
  onLoadTheirs?: () => void;
}

export interface OccBatchArgs {
  dataSource: any;
  /** The ordered cross-object operations, as `runBatchTransaction` takes them. */
  operations: BatchTransactionOperation[];
  /**
   * Index-aligned with `operations`: for an `update` / `delete`, the record
   * that operation addresses as the form read it, whose `updated_at` becomes
   * the operation's `expectedVersion`. A missing entry, or a record without a
   * string `updated_at`, leaves that operation unguarded, as `baseRecord` does
   * for `saveWithOcc`.
   */
  baseRecords: ReadonlyArray<unknown>;
  /** The save this batch is an attempt of, as `runBatchTransaction` takes it. */
  options?: BatchTransactionOptions;
  /**
   * Drops the user's input and shows the record as it is stored now. Offered
   * as **Load their version** in the conflict dialog; the save then ends as
   * `cancelled`. A host that cannot do so leaves it out.
   */
  onLoadTheirs?: () => void;
}

/** The batch committed, or it ended on a conflict as `cancelled` does in {@link OccSaveOutcome}. */
export type OccBatchOutcome =
  | { status: 'saved'; result: { results: any[] } }
  | { status: 'cancelled' };

/**
 * What this hook remembers about its last successful write to one record.
 */
interface WrittenVersion {
  /** `occVersionOf(baseRecord)` when that write was made: the read it superseded. */
  readVersion: string;
  /** `occVersionOf(result)`: the version that write returned. */
  version: string;
  /** The record that write returned: what a later conflict is compared with. */
  record: Record<string, unknown>;
}

/** One key per record, so a save to one record never carries another's version. */
function recordKey(objectName: string, recordId: string | number): string {
  return JSON.stringify([objectName, String(recordId)]);
}

/**
 * The `ifMatch` a save sends (objectui#10565).
 *
 * The forms hand in the record they READ as `baseRecord`, and a form that
 * stays open after a save still holds that read. Its `updated_at` stops being
 * current the moment this hook's own write lands: the server stamps a new one
 * and returns it with the saved record. Sending the read's token again made
 * the second save from a form that stays open answer `409 CONCURRENT_UPDATE`,
 * and the user met the conflict dialog over their own earlier save. That was
 * measured once against a real ObjectStack stack; the reading is on
 * objectui#10565 and nothing in this package re-derives it. The pins in
 * `occSave.secondSave.test.tsx` hold this rule against a double shaped like
 * that measurement.
 *
 * So once a write through this hook has landed, the version it returned is
 * sent instead, but only while the form still holds the SAME read. A
 * `baseRecord` with a different token is a newer read of the record (a
 * reload), and its token wins over anything remembered. With no token on
 * the read the save stays unguarded exactly as before: this changes which
 * version a guarded save sends, never whether a save is guarded.
 */
function versionToSend(
  written: WrittenVersion | undefined,
  readVersion: string | undefined,
): string | undefined {
  if (!readVersion) return undefined;
  return written && written.readVersion === readVersion ? written.version : readVersion;
}

interface ConflictState {
  /** Latest server-side version from the 409, for the overwrite retry. */
  currentVersion?: string;
  /**
   * The refusal text the PRODUCER marked as addressed to the end user
   * (`userMessage`, objectstack `79c46da90`), or `undefined` when the 409 carried no
   * marking. Read through `declaredUserMessage`, never duck-typed here: the
   * marking lands in two different places depending on which error the adapter
   * built (a typed member on `ConcurrentUpdateError`, the details bag on
   * `DataApiValidationError`), and that reader is the one place that knows both.
   */
  userMessage?: string;
  /** Labels of the fields the other save changed; empty when that is not known. */
  theirChanges: string[];
  /** Whether the host can load the other version. */
  canLoadTheirs: boolean;
}

/** What the user chose in the dialog. */
type ConflictChoice = 'overwrite' | 'theirs' | 'keep';

/** The write a 409 refused, as the dialog describes it. */
interface RefusedWrite {
  dataSource: any;
  objectName: string;
  /** The record as the form last knew it. */
  known: Record<string, unknown> | undefined;
  onLoadTheirs?: () => void;
}

/**
 * A version with a clock and no zone, `YYYY-MM-DD HH:mm:ss.SSS`. It is UTC, as
 * the server reads the same shape; `Date` alone would read the browser's zone.
 */
const ZONELESS_VERSION_RE = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/;

/**
 * The conflicting save's time, in the face every `datetime` cell on the page
 * behind the dialog draws, so the two read the same: the display zone the host
 * declared, and the DECLARED `locale`, never the machine's (objectui#9909).
 */
function formatVersionTime(raw: string | undefined, locale: string): string | null {
  if (!raw) return null;
  const date = toDisplayDate(raw.replace(ZONELESS_VERSION_RE, '$1T$2Z'));
  return Number.isNaN(date.getTime()) ? null : formatDateTime(date, { locale, style: 'compact' });
}

/**
 * OCC-guarded record update for the form variants.
 *
 * Returns `{ saveWithOcc, conflictDialog }`: call `saveWithOcc` where the
 * variant issued its raw `dataSource.update`, and render `conflictDialog`
 * anywhere in the variant's tree (it portals). A `cancelled` outcome means a
 * conflict after which nothing was written, because the user kept editing or
 * because the host had left the record by then — skip the success path and
 * leave the form open.
 *
 * `subject` names what the host is editing. A host that can move to another
 * record without unmounting passes it: when it changes, a dialog still open is
 * settled as **Keep editing**, and a save begun before that is `cancelled` on a
 * conflict without asking, so nobody overwrites a record no longer shown. That
 * holds as well when the host has come back to the first subject meanwhile, and
 * when it has unmounted: no dialog could be drawn then.
 */
export function useOccSave(subject?: string): {
  saveWithOcc: (args: OccSaveArgs) => Promise<OccSaveOutcome>;
  saveBatchWithOcc: (args: OccBatchArgs) => Promise<OccBatchOutcome>;
  conflictDialog: React.ReactNode;
} {
  const { t } = useOccTranslation();
  const displayLocale = useDisplayLocale();
  const { fieldLabel } = useSafeFieldLabel();
  const [conflict, setConflict] = React.useState<ConflictState | null>(null);
  // Resolver for the promise `saveWithOcc` awaits while the dialog is open.
  const decisionRef = React.useRef<((choice: ConflictChoice) => void) | null>(null);
  // Per record, the version this hook's last successful write returned
  // (objectui#10565). It lives exactly as long as the form that mounted this
  // hook; a remounted form reads the record again.
  const writtenRef = React.useRef(new Map<string, WrittenVersion>());

  const settle = React.useCallback((choice: ConflictChoice) => {
    decisionRef.current?.(choice);
    decisionRef.current = null;
    setConflict(null);
  }, []);

  // If the host unmounts mid-conflict (modal torn down) or moves on to another
  // subject, resolve as "keep editing" so the awaiting submit never hangs. The
  // moves are counted: a subject left and opened again is the same text, but
  // not the form that began the save.
  const movesRef = React.useRef(0);
  React.useEffect(() => () => {
    movesRef.current += 1;
    settle('keep');
  }, [settle, subject]);

  // What the form last knew of a record: the read, under this hook's own last write to it.
  const knownRecord = (key: string, read: unknown): Record<string, unknown> | undefined => {
    if (!read || typeof read !== 'object') return undefined;
    const written = writtenRef.current.get(key);
    return written && written.readVersion === occVersionOf(read)
      ? { ...(read as Record<string, unknown>), ...written.record }
      : (read as Record<string, unknown>);
  };

  // Open the dialog for one 409 and wait for the user's choice: `true` is
  // overwrite. The refused write is the caller's; this only asks, and not
  // about a subject the host has left since the save began (`begunAt`).
  const askOverwrite = React.useCallback(async (err: unknown, begunAt: number, refused?: RefusedWrite): Promise<boolean> => {
    if (movesRef.current !== begunAt) return false;
    const now = conflictRecordOf(err);
    let theirChanges: string[] = [];
    if (refused?.known && now) {
      try {
        const defs = (await refused.dataSource?.getObjectSchema?.(refused.objectName))?.fields;
        if (defs && typeof defs === 'object' && !Array.isArray(defs)) {
          theirChanges = fieldsChangedBetween(refused.known, now, defs)
            .map((name) => fieldLabel(refused.objectName, name, defs[name]?.label || name));
        }
      } catch {
        // Not known: the dialog asks without the names, and the choice stands.
      }
      if (movesRef.current !== begunAt) return false;
    }
    // A 409 an author MARKED says something this dialog's canned copy
    // cannot — which record, which team, what to do next. It used to be
    // dropped here, so every conflict read identically no matter what the
    // producer wrote (objectui#5902, inheriting objectui#5210's ruling).
    // Everything unmarked still answers `null`, so objectstack#3821's
    // protection is untouched.
    const marked = declaredUserMessage(err);
    const choice = await new Promise<ConflictChoice>((resolve) => {
      decisionRef.current = resolve;
      setConflict({
        currentVersion: conflictVersionOf(err),
        userMessage: marked ?? undefined,
        theirChanges,
        canLoadTheirs: !!refused?.onLoadTheirs,
      });
    });
    if (choice === 'theirs') refused?.onLoadTheirs?.();
    return choice === 'overwrite';
  }, [fieldLabel]);

  const saveWithOcc = React.useCallback(
    async ({ dataSource, objectName, recordId, payload, baseRecord, onLoadTheirs }: OccSaveArgs): Promise<OccSaveOutcome> => {
      const begunAt = movesRef.current;
      const key = recordKey(objectName, recordId);
      const readVersion = occVersionOf(baseRecord);
      const ifMatch = versionToSend(writtenRef.current.get(key), readVersion);
      // After a write lands, remember the version it returned for the next
      // save of this record. A result without one clears the entry, so that
      // save falls back to the read's token rather than to an older write's.
      const remember = (result: unknown) => {
        const version = occVersionOf(result);
        if (readVersion && version) writtenRef.current.set(key, { readVersion, version, record: result as Record<string, unknown> });
        else writtenRef.current.delete(key);
      };
      try {
        const result = await writePastMovedTotals({
          version: ifMatch,
          read: knownRecord(key, baseRecord),
          loadFields: () => fieldsOf(dataSource, objectName),
          write: (version) => dataSource.update(
            objectName, recordId, payload, version ? { ifMatch: version } : undefined,
          ),
        });
        remember(result);
        return { status: 'saved', result };
      } catch (err) {
        if (!isConcurrentUpdateError(err)) throw err;
        const overwrite = await askOverwrite(err, begunAt, {
          dataSource, objectName, known: knownRecord(key, baseRecord), onLoadTheirs,
        });
        if (!overwrite) return { status: 'cancelled' };
        // Re-key against the version the 409 reported: "apply my payload on
        // top of the record I now know about". Without one, fall back to an
        // unguarded write — the user explicitly chose to win.
        const cv = conflictVersionOf(err);
        const result = await dataSource.update(
          objectName, recordId, payload, cv ? { ifMatch: cv } : undefined,
        );
        // The overwrite is a write like any other: the next save sends the
        // version it returned, not the stale read and not the 409's version.
        remember(result);
        return { status: 'saved', result };
      }
    },
    [askOverwrite],
  );

  /**
   * The batch form of {@link saveWithOcc}, for a host that saves a record and
   * its child rows as one cross-object batch (objectstack#42729). Each
   * `update` / `delete` carries `expectedVersion` from its base record (the
   * same `versionToSend` rule, so a form that stays open sends the version its
   * own last save returned). A `409 CONCURRENT_UPDATE` writes nothing on a
   * transactional `/batch`, and opens the same dialog: **Keep editing** ends
   * with `cancelled`; **Overwrite** sends the batch again with the refused
   * operation re-keyed to the version the 409 named, every other operation
   * keeping its own, so a second stale record is asked about in turn. The
   * client's emulation of the batch (a data source without
   * `transactionalBatch`) names the operation the same way, and also which
   * operations ran before the refusal and stay written: those are not sent
   * again, the version each returned is remembered at once (so a Keep editing
   * followed by another save does not meet its own write as a conflict), and
   * the result the caller sees is still index-aligned with `operations`. A
   * 409 that names no operation (a custom adapter's own batch) re-sends it
   * with every operation unguarded: the user chose to win, as `saveWithOcc`
   * falls back to an unguarded write when the 409 names no version. An
   * `update` refused only because a total of its record moved is re-keyed
   * without asking; a `delete` is always asked about.
   */
  const saveBatchWithOcc = React.useCallback(
    async ({ dataSource, operations, baseRecords, options, onLoadTheirs }: OccBatchArgs): Promise<OccBatchOutcome> => {
      const begunAt = movesRef.current;
      const keyOf = (op: BatchTransactionOperation): string | undefined =>
        (op.action === 'update' || op.action === 'delete') && op.id != null ? recordKey(op.object, op.id) : undefined;
      const readVersions = operations.map((op, k) => (keyOf(op) ? occVersionOf(baseRecords[k]) : undefined));
      const versions = operations.map((op, k) => {
        const key = keyOf(op);
        return key ? versionToSend(writtenRef.current.get(key), readVersions[k]) : undefined;
      });
      // The next save of a record sends what a write to it returned.
      const remember = (k: number, echo: unknown) => {
        const key = keyOf(operations[k]);
        if (!key) return;
        const version = operations[k].action === 'update' ? occVersionOf(echo) : undefined;
        const readVersion = readVersions[k];
        if (readVersion && version) writtenRef.current.set(key, { readVersion, version, record: echo as Record<string, unknown> });
        else writtenRef.current.delete(key);
      };
      // Operations a non-atomic emulation already wrote (by index into
      // `operations`), with their echoes; `pending` is what is still to send.
      const committed = new Map<number, unknown>();
      let pending = operations.map((_, k) => k);
      let followed = 0;
      for (;;) {
        const guarded = operations.map((op, k) => (versions[k] ? { ...op, expectedVersion: versions[k] } : op));
        try {
          const sent = await runBatchTransaction(dataSource, pendingOperations(guarded, pending, committed), options);
          const sentEchoes = Array.isArray(sent?.results) ? sent.results : [];
          const echoes = committed.size === 0
            ? sentEchoes
            : operations.map((_, k) => (committed.has(k) ? committed.get(k) : sentEchoes[pending.indexOf(k)]));
          operations.forEach((_, k) => remember(k, echoes[k]));
          const result = committed.size === 0 ? sent : { ...sent, results: echoes };
          return { status: 'saved', result };
        } catch (err) {
          // Whatever the refusal, a write that landed has landed.
          for (const c of committedOperationsOf(err)) {
            const k = pending[c.index];
            if (k === undefined || committed.has(k)) continue;
            committed.set(k, c.result);
            remember(k, c.result);
          }
          if (!isConcurrentUpdateError(err)) throw err;
          const index = failedOperationIndexOf(err);
          const failed = index !== undefined ? pending[index] : undefined;
          const refused = failed !== undefined ? operations[failed] : undefined;
          const refusedKey = refused && keyOf(refused);
          const known = failed !== undefined && refusedKey ? knownRecord(refusedKey, baseRecords[failed]) : undefined;
          const past = refused?.action === 'update' && followed < operations.length + TOTALS_FOLLOWED
            ? await versionPastMovedTotals(err, known, () => fieldsOf(dataSource, refused.object))
            : undefined;
          if (past !== undefined) followed += 1;
          else if (!await askOverwrite(err, begunAt, { dataSource, objectName: refused?.object ?? '', known, onLoadTheirs })) {
            return { status: 'cancelled' };
          }
          if (failed !== undefined) {
            // No version named: that operation goes unguarded; the user chose to win.
            versions[failed] = conflictVersionOf(err);
          } else {
            versions.fill(undefined);
          }
          pending = pending.filter((k) => !committed.has(k));
        }
      }
    },
    [askOverwrite],
  );

  const latestTime = formatVersionTime(conflict?.currentVersion, displayLocale);

  const conflictDialog = (
    <AlertDialog open={!!conflict} onOpenChange={(open) => { if (!open) settle('keep'); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-500" aria-hidden />
            {t('form.conflictTitle')}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {/*
              The producer's marking leads, in its own right — and does NOT
              replace the sentence under it. That sentence does two jobs in one
              paragraph: it says why the write was refused, AND it explains what
              the destructive button will do. `userMessage` is a refusal
              message, not affordance copy this surface owns, so evicting the
              paragraph would leave "Overwrite" unexplained on the one surface
              where the choice is irreversible. Rendered verbatim: the author
              already wrote and localized it for their user.
            */}
            {conflict?.userMessage && (
              <span className="mb-2 block font-medium text-foreground">
                {conflict.userMessage}
              </span>
            )}
            {t('form.conflictMessage')}
            {conflict && conflict.theirChanges.length > 0 && (
              <span className="mt-2 block text-foreground" data-testid="conflict-their-changes">
                {t('form.conflictTheirChanges', { fields: conflict.theirChanges.join(t('validation.formInvalidJoiner')) })}
              </span>
            )}
            {latestTime && (
              <span className="mt-2 block text-xs text-muted-foreground">
                {t('form.conflictLatestVersion', { time: latestTime })}
              </span>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <button
            type="button"
            className={cn(buttonVariants({ variant: 'outline' }))}
            onClick={() => settle('keep')}
          >
            {t('form.keepEditing')}
          </button>
          {conflict?.canLoadTheirs && (
            <button
              type="button"
              className={cn(buttonVariants({ variant: 'outline' }))}
              onClick={() => settle('theirs')}
            >
              {t('form.conflictLoadTheirs')}
            </button>
          )}
          <button
            type="button"
            className={cn(buttonVariants({ variant: 'destructive' }))}
            onClick={() => settle('overwrite')}
          >
            {t('form.conflictOverwrite')}
          </button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { saveWithOcc, saveBatchWithOcc, conflictDialog };
}
