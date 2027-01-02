/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { useCallback, useRef, useState } from 'react';
import type { ActionResult, BulkActionDef, BulkWriteResult, DataSource } from '@object-ui/types';
import { RelatedCountStore } from '@object-ui/components';
import { captureUpdateUndoVersions, executeBulkBatch } from '@object-ui/core';
import { isConcurrentUpdateError } from '@object-ui/plugin-detail';
import { declaredUserMessage } from '@object-ui/react';
import { countMissingRecords } from './bulkMissing';
import { readBulkPriorValues, type BulkUndoFind } from './bulkUndo';
import { normalizeMultiValuePatch, type MultiValueFieldDef } from './multiValueFields';

export interface BulkRowError {
  id: string;
  /** The failure's whole text — what the error CSV records for the row. */
  error: string;
  /**
   * The refusal's producer-marked `userMessage` (`declaredUserMessage`), set
   * only when it carried one: the words written for the user, by a handler or
   * by the server. Every operation sets it — update, delete, a promoted
   * per-record action, and an undo. The result lists it for the row in place
   * of `error`, which stays the whole text (objectstack#34215).
   */
  userMessage?: string;
  /**
   * Set only by an undo: the record was changed after the run, so the server
   * refused the restore and the later values stay. The result says so in its
   * own words and offers no retry, which would be refused every time.
   */
  changedSince?: true;
}

/**
 * A record whose per-record dispatch answered a deliberate refusal: a `flow`
 * action whose run ended `outcome: 'refused'` (`ActionResult.refusal`). It is
 * neither succeeded (nothing was written) nor failed (nothing went wrong, and
 * re-running it gets the same answer), so the result reports it apart, with
 * the sentence the engine rendered for THIS record.
 */
export interface BulkRowRefusal {
  id: string;
  /** The engine-rendered refusal, `''` when the producer sent none. */
  message: string;
}

/**
 * A record whose per-record dispatch started a run that paused at a screen and
 * waits for input: a `flow` action whose run is suspended on a `screen` node
 * (`ActionResult.paused`, objectstack#36931). It is not succeeded (the run has
 * not finished, and nothing says it will), not failed (nothing went wrong) and
 * not refused, so the result reports it apart. Its screen is the flow
 * handler's to show; the console shows every paused record's screen in turn.
 */
export interface BulkRowPause {
  id: string;
}

/**
 * A record whose run waits for something other than input at a screen: a timer,
 * a signal or an approval (`ActionResult.waiting`, objectstack#48595). Counted
 * apart as a {@link BulkRowPause} is, and told apart from it because nothing
 * opens for it and the person has nothing to fill in.
 */
export interface BulkRowWait {
  id: string;
}

/**
 * What a per-record dispatch ({@link BulkExecutorOptions.runAction}) resolves
 * with when the action answered a refusal, or started a run that paused at a
 * screen or waits for a timer or an approval. Resolving with nothing means the
 * record succeeded. An aggregate dispatch
 * ({@link BulkExecutorOptions.runAggregate}) hands over the same verdict for
 * its one run.
 */
export type BulkRecordVerdict =
  | { refusal: { message: string }; paused?: undefined; waiting?: undefined }
  | { paused: true; refusal?: undefined; waiting?: undefined }
  | { waiting: true; refusal?: undefined; paused?: undefined };

export interface BulkProgress {
  total: number;
  done: number;
  failed: number;
  /** Records a per-record dispatch answered with a refusal ({@link BulkRowRefusal}). */
  refused: number;
  /** Records whose per-record run paused at a screen ({@link BulkRowPause}). */
  paused: number;
  /** Records whose run waits for a timer or an approval ({@link BulkRowWait}). */
  waiting: number;
  inFlight: boolean;
}

export interface BulkResult {
  total: number;
  succeeded: number;
  failed: number;
  errors: BulkRowError[];
  /**
   * Set only when a per-record dispatch answered one or more records with a
   * refusal: those records, each with its own sentence, in selection order,
   * except that a failed record whose `retry()` is refused is appended last.
   * They are counted neither as succeeded nor as failed, so
   * `succeeded + failed + refused.length + paused.length === total` on a
   * per-record run (see `paused`), and `errors` carries no entry for them.
   * When an aggregate run was refused: every dispatched record, all with the
   * one sentence.
   */
  refused?: BulkRowRefusal[];
  /**
   * Set only when a per-record dispatch started a run that paused at a screen
   * for one or more records: those records, in selection order, except that a
   * failed record whose `retry()` pauses is appended last. They wait for
   * input, so they are counted neither as succeeded, nor as failed, nor as
   * refused: `succeeded + failed + refused.length + paused.length === total`
   * on a per-record run, and `errors` carries no entry for them. When an
   * aggregate run paused: every dispatched record, all at the one screen.
   */
  paused?: BulkRowPause[];
  /**
   * Set only when the run of one or more records waits for a timer, a signal
   * or an approval: those records, ordered as `paused` is, and counted in no
   * other member, so they are one more term of the sum `paused` states. When
   * an aggregate run waits: every dispatched record.
   */
  waiting?: BulkRowWait[];
  /**
   * Set only when an `execution: 'aggregate'` run (objectui#3139) REJECTED.
   *
   * An aggregate dispatch is one call for the whole selection, and its
   * rejection says nothing about which rows the handler had already written
   * before it stopped: a non-transactional loop over the selection can move
   * some rows and then reject once. So the run has ONE outcome, not N row
   * outcomes. `message` is the rejection's producer-marked `userMessage`
   * (`declaredUserMessage`), falling back to the error's own message; it is
   * shown once, for the selection. `errors` carries no per-row entry for it,
   * and `succeeded` / `failed` are not a per-row count the dialog may print.
   *
   * `missing` is how many of the `total` selected records the caller can no
   * longer read: deleted since they were selected, or no longer shown to the
   * caller. Set only when the rejection said a record was not found
   * (`recordNotFound`) and at least one selected record is gone; the dialog
   * then says that in place of `message`, which names no record.
   */
  aggregateRejection?: { message: string; missing?: number };
  /**
   * Set only when an `execution: 'aggregate'` run RESOLVED with a value that
   * carries a `succeeded` or `failed` member but does not parse as
   * `BulkActionResultSchema` (`@objectstack/spec/ui`). The handler finished,
   * but its answer cannot say which rows it wrote, so the run has ONE outcome
   * for the selection, exactly like {@link BulkResult.aggregateRejection}:
   * `errors` carries no per-row entry and `succeeded` / `failed` are not a
   * per-row count the dialog may print. Never reported as full success.
   */
  aggregateUnreadable?: true;
  /**
   * Set only when an `execution: 'aggregate'` run RESOLVED with a parsed
   * `BulkActionResult` that named some selected ids in NEITHER list: those
   * ids, in selection order. They are counted neither as succeeded nor as
   * failed — the handler did not confirm them — so
   * `succeeded + failed + aggregateUnconfirmed.length === total`.
   */
  aggregateUnconfirmed?: string[];
  /**
   * Set only when an `execution: 'aggregate'` run RESOLVED with a readable
   * answer and the action reported its own success: its message, or the
   * `resultDialog` the person has already read and closed.
   *
   * `perRow` says whether the answer was a parsed `BulkActionResult`. When it
   * was not, `succeeded` is the size of the selection and no count of rows the
   * handler wrote, so the dialog shows the report in place of the count.
   */
  aggregateReport?: AggregateSuccessReport & { perRow: boolean };
}

/** How one aggregate dispatch reported its success (`ActionResult.successReport`). */
export type AggregateSuccessReport = NonNullable<ActionResult['successReport']>;

/**
 * How an `execution: 'aggregate'` dispatch's resolve value reads, against the
 * ids the run dispatched (`params._selectedIds`).
 *
 * - `none`: the value has NEITHER a `succeeded` nor a `failed` own member
 *   (nothing, a summary, an artifact link) — the one call covered every id.
 * - `unreadable`: it has one of them but does not parse as
 *   `BulkActionResultSchema`.
 * - `rows`: it parsed. Ids outside the selection are dropped; a duplicate
 *   counts once; an id in both lists counts as failed; when one id is in
 *   `failed` twice, the first entry's message wins; a selected id in neither
 *   list is `unconfirmed`, never succeeded.
 */
export type AggregateResultReading =
  | { kind: 'none' }
  | { kind: 'unreadable' }
  | {
    kind: 'rows';
    succeeded: string[];
    failed: Array<{ id: string; message: string }>;
    unconfirmed: string[];
  };

export async function readAggregateResult(value: unknown, selectedIds: readonly string[]): Promise<AggregateResultReading> {
  const carriesMember = value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && (Object.prototype.hasOwnProperty.call(value, 'succeeded')
      || Object.prototype.hasOwnProperty.call(value, 'failed'));
  if (!carriesMember) return { kind: 'none' };

  // Loaded here, after the handler's own await, so a list page draws without the
  // schema graph (objectstack#42813). A schema that cannot load leaves the answer
  // unread, and an unread answer is reported as one, never as full success.
  const schemas = await import('../specUiSchemas').catch(() => null);
  const parsed = schemas?.BulkActionResultSchema.safeParse(value);
  if (!parsed?.success) return { kind: 'unreadable' };

  const selected = new Set(selectedIds);
  const failedById = new Map<string, string>();
  for (const entry of parsed.data.failed) {
    if (selected.has(entry.id) && !failedById.has(entry.id)) failedById.set(entry.id, entry.message);
  }
  const succeededIds = new Set<string>();
  for (const id of parsed.data.succeeded) {
    if (selected.has(id) && !failedById.has(id)) succeededIds.add(id);
  }
  const ordered = [...selected];
  return {
    kind: 'rows',
    succeeded: ordered.filter((id) => succeededIds.has(id)),
    failed: [...failedById].map(([id, message]) => ({ id, message })),
    unconfirmed: ordered.filter((id) => !succeededIds.has(id) && !failedById.has(id)),
  };
}

export interface BulkExecutorOptions {
  /** ObjectQL resource name (e.g. 'account'). */
  resource: string;
  /**
   * Object-schema `fields` map for `resource`. When provided, patches built
   * from `def.patch` + params are shape-normalized before hitting the data
   * source: a lone scalar aimed at a multi-value field (multiselect / tags /
   * checkboxes, or select / lookup / user / file / image with
   * `multiple: true`) is wrapped into a single-element array (#2204).
   */
  objectFields?: Record<string, MultiValueFieldDef>;
  /**
   * The data-source members the executor calls. The two BULK doors are
   * DERIVED from the `DataSource` contract (`DataSource['bulkUpdate']`,
   * `DataSource['bulkDelete']`) rather than restated, so they cannot drift
   * from the interface every in-tree adapter implements (objectui#9722).
   *
   * ## Why the bulk doors are derived and the two per-row doors are not
   *
   * The restatement this replaces still spelled the pre-objectui#9511
   * `ReadonlyArray<string | number>` for `bulkUpdate` / `bulkDelete`. Under
   * `strictFunctionTypes` those two are compared CONTRAVARIANTLY — they are
   * declared with property syntax here — so the narrowed `DataSource` was not
   * assignable to this face at all, and the one in-tree hand-off
   * (`ObjectGrid` → `BulkActionDialog`) only compiled because it erased the
   * check with an `as any`. Deriving is what makes that hand-off a real
   * check again, and what keeps it one.
   *
   * `update` / `delete` stay spelled out, deliberately: this executor
   * DISCARDS what they resolve to, so it must not demand `DataSource`'s
   * return types. Measured while repairing this card — `Pick`ing all four
   * members instead reddened four in-tree doubles in
   * `__tests__/useBulkExecutor.test.ts` on `delete`'s `Promise<boolean>`
   * alone, i.e. it NARROWS what a consumer may inject for a return value the
   * executor never reads. Their id and patch parameters are spelled to match
   * `DataSource` and are checked against it by the same hand-off.
   *
   * It stays a STRUCTURAL face either way: nothing here demands a whole
   * `DataSource`, so any compatible adapter is still injectable.
   *
   * ⚠️ `bulkUpdate` / `bulkDelete` remain optional because they are optional
   * on `DataSource` — an adapter with no server-side bulk primitive keeps
   * working through the per-row fallback below. The executor only ever hands
   * them ids it has already reduced to `string`, so the narrowed door costs
   * it nothing. Either may resolve to a count or to a `BulkWriteResult`
   * naming each failed id (objectui#13442); the executor reads both.
   *
   * `batchMutationEvents` is derived the same way, and optional for the same
   * reason (objectui#13442): when the adapter has it, a run's writes notify
   * subscribed views once at the end instead of once per row.
   *
   * `find` reads what the selected records hold before an `update` run writes
   * them, which is what Undo restores. Optional: without it the selected rows'
   * own values stand in, where they have them (`readBulkPriorValues`). It also
   * counts the selected records that are gone after an aggregate run was
   * refused for one (`countMissingRecords`).
   */
  dataSource: {
    find?: BulkUndoFind;
    update: (
      resource: string,
      id: string,
      patch: Record<string, unknown>,
      opts?: { ifMatch?: string },
    ) => Promise<unknown>;
    delete: (resource: string, id: string) => Promise<unknown>;
    bulkUpdate?: DataSource['bulkUpdate'];
    bulkDelete?: DataSource['bulkDelete'];
    batchMutationEvents?: DataSource['batchMutationEvents'];
  };
  /**
   * Per-record dispatcher for a PROMOTED bulk action — one declared object
   * action (placed at `selection`, or named in a block's `bulkActions` and
   * resolved against `objectDef.actions`) applied to N selected records (objectui#3002).
   *
   * Such a def carries `operation: 'custom'` plus `def.actionDef`; the data
   * source has no idea what the action does, so the grid injects this to run it
   * through the action runner. Client fan-out — one dispatch per record — is
   * the only semantics the single-record action contract supports (`params` /
   * `recordIdParam` / `visible` are all per-record); a server-side "take every
   * id at once" variant would need its own spec key and endpoint contract.
   *
   * MUST reject on failure: the executor attributes per-row errors from the
   * rejection reason, so resolving on a failed action would report it as a
   * success (the exact #2960 failure mode this whole path exists to kill).
   * Reject with an error that carries the producer's `userMessage` when the
   * failure has one — the row shows it, the error CSV keeps the message.
   *
   * A record the action REFUSED (a flow run that ended `refused`) is no
   * failure: resolve with a {@link BulkRecordVerdict} carrying the refusal's
   * sentence. The executor counts it as refused, never succeeded, and lists it
   * with its own sentence (`BulkResult.refused`). A record whose run PAUSED at
   * a screen resolves with `{ paused: true }`: the executor counts it as
   * waiting for input, never succeeded (`BulkResult.paused`). One that waits
   * for a timer or an approval resolves with `{ waiting: true }`
   * (`BulkResult.waiting`).
   *
   * When absent, `operation: 'custom'` keeps its historical meaning: no
   * mutation, the consumer wires `onComplete`.
   */
  runAction?: (
    def: BulkActionDef,
    row: Record<string, unknown>,
    params: Record<string, unknown>,
  ) => Promise<BulkRecordVerdict | void>;
  /**
   * Whole-selection dispatcher for a promoted def that opted into
   * `execution: 'aggregate'` (objectui#3139) — the "take every id at once"
   * variant the per-record contract above cannot express. Called EXACTLY ONCE
   * per run with every eligible row; the grid's implementation injects
   * `params._selectedIds` and dispatches the action a single time, so the
   * server can produce one aggregate artifact (zip, merged PDF…) for the
   * whole selection.
   *
   * MUST resolve with the handler's own return value: the executor reads it
   * per row (`readAggregateResult`). A handler that moved some rows and
   * refused others resolves with a `BulkActionResult`
   * (`{ succeeded, failed }`, `@objectstack/spec/ui`); a value with neither
   * member counts as covering the whole selection. When the action reported
   * its own success, the dispatcher hands that report to `reportSuccess`
   * before it resolves (`BulkResult.aggregateReport`). When the one run was
   * refused or paused at a screen, it hands that to `reportVerdict` instead,
   * and every dispatched record takes the verdict. MUST reject when the
   * handler could not produce an outcome at all. A rejection is ONE outcome
   * for the whole selection (`BulkResult.aggregateRejection`), never N row
   * failures: the call cannot say which rows it wrote before it stopped.
   * Reject with an error that carries the producer's `userMessage` when the
   * failure has one — the result shows it. Set `recordNotFound: true` on it
   * when the refusal's code was `RECORD_NOT_FOUND`: the executor then counts
   * the selected records that are gone.
   *
   * When absent, an `execution: 'aggregate'` def FAILS LOUDLY rather than
   * quietly degrading to per-record fan-out — N dispatches against an
   * endpoint written for one `_selectedIds` call would be N misfires, not a
   * fallback. Wiring this without the def opting in changes nothing: the
   * def's own `execution` key selects the mode, never the capability.
   */
  runAggregate?: (
    def: BulkActionDef,
    rows: Array<Record<string, unknown>>,
    params: Record<string, unknown>,
    reportSuccess: (report: AggregateSuccessReport) => void,
    reportVerdict: (verdict: BulkRecordVerdict) => void,
  ) => Promise<unknown>;
}

/** Note the version a write left a record at, where its answer carries one. */
function keepVersion(versions: Map<string, string>, id: string, record: unknown): void {
  const { version } = captureUpdateUndoVersions(undefined, record);
  if (version) versions.set(id, version);
}

/** Whether a run wrote something and every value it replaced is known. */
function isEveryPriorKnown(state: { prior: ReadonlyMap<string, unknown>; written: ReadonlySet<string> }): boolean {
  return state.written.size > 0 && [...state.written].every(id => state.prior.has(id));
}

/**
 * Sequential executor for bulk actions. Iterates the selected records in
 * configurable batches. For `update` operations the hook prefers the
 * adapter's `bulkUpdate` primitive (one HTTP request per batch); when it's
 * absent or throws, it falls back to per-row `dataSource.update`/`delete`
 * via `Promise.allSettled` so a single failure never aborts the run.
 *
 * In addition to running, the hook also exposes:
 *   - `undo()`   — write back what the last update run replaced; offered only
 *     while `undoable` is true, i.e. every prior value of every record is known
 *   - `retry(id)`— re-attempt a single failed row: the last run's change, or,
 *     after an undo, that record's restore
 *
 * Bulk vs per-row tradeoff:
 * - Bulk halves network round-trips and lets the server enforce atomicity
 *   inside a single transaction (typical "mark all read" use case).
 * - Per-row preserves exact (id, error) attribution for the result CSV.
 * - The hook automatically falls back from bulk to per-row when bulkUpdate
 *   throws, so users still get actionable error detail on hard failures.
 *   Soft (`succeeded < total`) shortfalls keep their per-record ids and
 *   server reasons when the adapter reports them (`BulkWriteResult`,
 *   objectui#13442); only failures it does not name fold into one aggregate
 *   entry per batch — see `executeBulkBatch`.
 *
 * Refreshes: a run (and an undo) executes inside the adapter's
 * `batchMutationEvents` scope when it has one, so subscribed views refetch
 * once per run rather than once per row (objectui#13442). Without that, a
 * one-row-per-batch run over a 100-row list refetched and re-rendered the
 * whole list after every row, and the gaps that left between requests were
 * most of the wall time.
 *
 * A `custom` def with `execution: 'aggregate'` (objectui#3139) does not ride
 * the bulk-first decision tree: it is ONE `runAggregate` dispatch for the
 * entire selection (never chunked, never fanned out per record against a
 * single-call endpoint). Rejected, the result carries one `aggregateRejection`
 * for the selection instead of the same error attributed to every row,
 * because the call cannot say which rows it had already written. Resolved,
 * its value is read by `readAggregateResult`: a `BulkActionResult` reports
 * per row (succeeded, failed with the handler's message, or not confirmed);
 * a value that carries `succeeded` / `failed` but does not parse is one
 * `aggregateUnreadable` outcome; any other value covers every row. A run that
 * was refused or paused at a screen puts every row in `refused` or `paused`.
 */
export function useBulkExecutor({ resource, dataSource, objectFields, runAction, runAggregate }: BulkExecutorOptions) {
  const [progress, setProgress] = useState<BulkProgress>({
    total: 0,
    done: 0,
    failed: 0,
    refused: 0,
    paused: 0,
    waiting: 0,
    inFlight: false,
  });
  const [result, setResult] = useState<BulkResult | null>(null);
  // Whether Undo can put back everything the most recent update run wrote.
  const [undoable, setUndoable] = useState(false);
  // What the last update run needs to be undone: the values each selected
  // record held before it, where all of them are known, the ids the run wrote,
  // and the version it left each of them at, where the write answered one.
  // `undone` says an undo ran, so what is left to retry is a restore.
  const undoRef = useRef<{
    prior: Map<string, Record<string, unknown>>;
    written: Set<string>;
    versions: Map<string, string>;
    undone: boolean;
  }>({ prior: new Map(), written: new Set(), versions: new Map(), undone: false });
  const lastRunRef = useRef<{
    def: BulkActionDef;
    rows: Array<Record<string, unknown>>;
    params: Record<string, unknown>;
  } | null>(null);

  /**
   * Run `work` inside the adapter's `batchMutationEvents` scope when it has
   * one (objectui#13442), so the writes `work` makes notify subscribed views
   * once when it settles instead of once per row. Called as a member, so an
   * adapter's own `this` is intact.
   */
  const holdingMutationEvents = useCallback(
    <R,>(work: () => Promise<R>): Promise<R> =>
      typeof dataSource.batchMutationEvents === 'function'
        ? dataSource.batchMutationEvents(work)
        : work(),
    [dataSource],
  );

  const reset = useCallback(() => {
    setProgress({ total: 0, done: 0, failed: 0, refused: 0, paused: 0, waiting: 0, inFlight: false });
    setResult(null);
    setUndoable(false);
    undoRef.current = { prior: new Map(), written: new Set(), versions: new Map(), undone: false };
    lastRunRef.current = null;
  }, []);

  const run = useCallback(
    async (
      def: BulkActionDef,
      rows: Array<Record<string, unknown>>,
      params: Record<string, unknown>,
    ): Promise<BulkResult> => {
      const total = rows.length;
      // An aggregate custom def (objectui#3139) is ONE call for the whole
      // selection by contract, so `batchSize` deliberately does not apply —
      // chunking would turn "one zip for N devices" into ceil(N/batchSize)
      // zips. `maxRecords` still gates the run (the dialog blocks over-limit
      // selections before this executes).
      const isAggregate =
        def.operation === 'custom' && def.execution === 'aggregate' && !!def.actionDef;
      const batchSize = isAggregate
        ? Math.max(1, rows.length)
        : Math.max(1, def.batchSize ?? 200);
      const errors: BulkRowError[] = [];
      // Record id → the refusal its per-record dispatch answered (custom runner only).
      const refusalMessages = new Map<string, string>();
      const refused: BulkRowRefusal[] = [];
      // Record ids whose per-record run paused at a screen (custom runner only).
      const pausedIds = new Set<string>();
      const paused: BulkRowPause[] = [];
      // Record ids whose per-record run waits off screen (custom runner only).
      const waitingIds = new Set<string>();
      const waiting: BulkRowWait[] = [];
      let succeeded = 0;
      let failed = 0;
      let aggregateRejection: BulkResult['aggregateRejection'];
      let aggregateUnreadable = false;
      let aggregateUnconfirmed: string[] = [];
      let aggregateReport: BulkResult['aggregateReport'];

      setResult(null);
      setProgress({ total, done: 0, failed: 0, refused: 0, paused: 0, waiting: 0, inFlight: true });

      const buildPatch = (): Record<string, unknown> =>
        normalizeMultiValuePatch({ ...(def.patch ?? {}), ...params }, objectFields);

      // Read what the run is about to replace, for `update` operations only:
      // `delete` is irreversible from the client, and `custom` actions don't
      // necessarily mutate the record itself.
      setUndoable(false);
      // Called as a member, so an adapter's own `this` is intact.
      const find: BulkUndoFind | undefined = typeof dataSource.find === 'function'
        ? (name, query) => dataSource.find!(name, query)
        : undefined;
      const prior = def.operation === 'update'
        ? await readBulkPriorValues({
          find,
          resource,
          rows,
          fields: Object.keys(buildPatch()),
          objectFields,
        })
        : new Map<string, Record<string, unknown>>();
      const versions = new Map<string, string>();

      await holdingMutationEvents(async () => {
        for (let i = 0; i < rows.length; i += batchSize) {
          const batch = rows.slice(i, i + batchSize);

          // Collect ids up-front so both bulk and per-row paths share the
          // same id list (and the same "missing id" failures).
          const validIds: string[] = [];
          for (let k = 0; k < batch.length; k += 1) {
            const id = batch[k].id != null ? String(batch[k].id) : '';
            if (id) {
              validIds.push(id);
            } else {
              failed += 1;
              errors.push({ id: `index_${i + k}`, error: 'Missing record id' });
            }
          }

          if (validIds.length === 0) {
            setProgress({ total, done: succeeded, failed, refused: refused.length, paused: paused.length, waiting: waiting.length, inFlight: true });
            continue;
          }

          // Row lookup for the runner paths, which need the whole record (not
          // just its id) to attach as `_rowRecord` / hand to the aggregate call.
          const rowById = new Map<string, Record<string, unknown>>();
          for (const row of batch) {
            const id = row.id != null ? String(row.id) : '';
            if (id) rowById.set(id, row);
          }

          // Aggregate mode: the ONE call for the whole selection — even a
          // single selected row goes through it, because the target endpoint
          // reads `_selectedIds`, which the per-record dispatch shape never
          // carries. Rejected, the run has one outcome for the selection, not
          // the same error attributed to each row — the call cannot say which
          // rows it had written before it stopped. Resolved, its value is read
          // per row against the ids it was dispatched with.
          if (isAggregate) {
            try {
              if (!runAggregate) {
                throw new Error(`Aggregate action ${def.name} has no dispatcher wired`);
              }
              let report: AggregateSuccessReport | undefined;
              const verdicts: BulkRecordVerdict[] = [];
              const resolved = await runAggregate(
                def,
                validIds.map((id) => rowById.get(id) ?? { id }),
                { ...params },
                (answered) => { report = answered; },
                (verdict) => { verdicts.push(verdict); },
              );
              const refusal = verdicts.find((verdict) => verdict.refusal)?.refusal;
              const pauses = verdicts.some((verdict) => verdict.paused);
              const waits = verdicts.some((verdict) => verdict.waiting);
              const reading = await readAggregateResult(resolved, validIds);
              if (report && reading.kind !== 'unreadable') {
                // A run that waits is counted too: the message alone would
                // read as done.
                aggregateReport = { ...report, perRow: reading.kind === 'rows' || waits };
              }
              if (refusal) {
                // One run, one answer: it covers every record it was given
                // (objectstack#48192).
                refused.push(...validIds.map((id) => ({ id, message: refusal.message })));
              } else if (pauses) {
                paused.push(...validIds.map((id) => ({ id })));
              } else if (waits) {
                waiting.push(...validIds.map((id) => ({ id })));
              } else if (reading.kind === 'none') {
                succeeded += validIds.length;
              } else if (reading.kind === 'unreadable') {
                failed += validIds.length;
                aggregateUnreadable = true;
              } else {
                succeeded += reading.succeeded.length;
                failed += reading.failed.length;
                errors.push(...reading.failed.map(({ id, message }) => ({ id, error: message })));
                aggregateUnconfirmed = reading.unconfirmed;
              }
            } catch (e) {
              failed += validIds.length;
              const missing = (e as { recordNotFound?: unknown } | null)?.recordNotFound === true
                ? await countMissingRecords({ find, resource, ids: validIds })
                : 0;
              aggregateRejection = {
                message: declaredUserMessage(e)
                  ?? (e instanceof Error ? e.message : String(e)),
                ...(missing > 0 ? { missing } : {}),
              };
            }
            setProgress({ total, done: succeeded, failed, refused: refused.length, paused: paused.length, waiting: waiting.length, inFlight: true });
            continue;
          }

          // Decide whether the adapter can collapse this whole batch into 1
          // call. Single-row batches skip bulk (no win, just overhead).
          const allowBulk = validIds.length >= 2;
          let bulkCall: ((ids: string[]) => Promise<number | BulkWriteResult>) | undefined;
          let label = 'bulk';
          if (def.operation === 'update' && typeof dataSource.bulkUpdate === 'function') {
            bulkCall = async (ids) => {
              const answer = await dataSource.bulkUpdate!(resource, ids, buildPatch());
              if (typeof answer !== 'number') {
                for (const [id, version] of Object.entries(answer.versions ?? {})) versions.set(id, version);
              }
              return answer;
            };
            label = 'bulk update';
          } else if (def.operation === 'delete' && typeof dataSource.bulkDelete === 'function') {
            bulkCall = (ids) => dataSource.bulkDelete!(resource, ids);
            label = 'bulk delete';
          }

          const perRow = (id: string): Promise<unknown> => {
            switch (def.operation) {
              case 'delete':
                return dataSource.delete(resource, id);
              case 'update':
                return dataSource.update(resource, id, buildPatch()).then(record => keepVersion(versions, id, record));
              case 'custom':
                // (Aggregate mode never reaches here: it settled above.)
                // A PROMOTED def (`actionDef` present) runs its object action once
                // per record through the injected runner. Without one, this is
                // the historical callout shape — no mutation, caller wires
                // onComplete.
                // A rejection settles the row as failed, and `executeBulkBatch`
                // keeps its whole message and its `userMessage`. A refusal or
                // pause verdict settles the row as fulfilled and is
                // moved out of the succeeded count below.
                return def.actionDef && runAction
                  ? runAction(def, rowById.get(id) ?? { id }, { ...params }).then(
                    (verdict) => {
                      if (verdict?.refusal) refusalMessages.set(id, verdict.refusal.message);
                      else if (verdict?.paused) pausedIds.add(id);
                      else if (verdict?.waiting) waitingIds.add(id);
                    },
                  )
                  : Promise.resolve();
              default:
                return Promise.reject(new Error(`Unknown operation: ${def.operation}`));
            }
          };

          const outcome = await executeBulkBatch(
            { ids: validIds, originalSize: batch.length, offset: i, allowBulk, label },
            { bulkCall, perRow },
          );
          // A refused record's dispatch resolved, so the batch counted it as
          // succeeded; it is refused instead (it wrote nothing).
          const batchRefused = validIds
            .filter((id) => refusalMessages.has(id))
            .map((id) => ({ id, message: refusalMessages.get(id) ?? '' }));
          refused.push(...batchRefused);
          // So did a record whose run paused at a screen; it waits instead.
          const batchPaused = validIds.filter((id) => pausedIds.has(id)).map((id) => ({ id }));
          paused.push(...batchPaused);
          // And one whose run waits for a timer or an approval.
          const batchWaiting = validIds.filter((id) => waitingIds.has(id)).map((id) => ({ id }));
          waiting.push(...batchWaiting);
          succeeded += outcome.succeeded - batchRefused.length - batchPaused.length - batchWaiting.length;
          failed += outcome.failed;
          errors.push(...outcome.errors);
          setProgress({ total, done: succeeded, failed, refused: refused.length, paused: paused.length, waiting: waiting.length, inFlight: true });
        }
      });

      const finalResult: BulkResult = {
        total,
        succeeded,
        failed,
        errors,
        ...(refused.length > 0 ? { refused } : {}),
        ...(paused.length > 0 ? { paused } : {}),
        ...(waiting.length > 0 ? { waiting } : {}),
        ...(aggregateRejection ? { aggregateRejection } : {}),
        ...(aggregateUnreadable ? { aggregateUnreadable: true as const } : {}),
        ...(aggregateUnconfirmed.length > 0 ? { aggregateUnconfirmed } : {}),
        ...(aggregateReport ? { aggregateReport } : {}),
      };
      // Only rows that actually succeeded are undone: a row whose mutation
      // never landed holds its own value already.
      const failedIds = new Set(errors.map(e => e.id));
      const written = new Set(def.operation === 'update'
        ? rows.map(row => String(row.id ?? '')).filter(id => id !== '' && !failedIds.has(id))
        : []);
      undoRef.current = { prior, written, versions, undone: false };
      setUndoable(succeeded > 0 && isEveryPriorKnown(undoRef.current));
      lastRunRef.current = { def, rows, params };
      setProgress({ total, done: succeeded, failed, refused: refused.length, paused: paused.length, waiting: waiting.length, inFlight: false });
      setResult(finalResult);
      // Mutating any row in `resource` may have changed how many records
      // belong to a parent (e.g. deleting Contacts under an Account). Drop
      // every cached count for this resource so the next page render
      // re-probes. Cheap — counts are 1-int values. A rejected or unreadable
      // aggregate run, or one that left rows unconfirmed, may have written
      // rows nobody counted, so it invalidates too, and so does a run that
      // paused at a screen or waits: its steps before that may have written.
      if (succeeded > 0 || paused.length > 0 || waiting.length > 0 || aggregateRejection || aggregateUnreadable || aggregateUnconfirmed.length > 0) {
        RelatedCountStore.invalidate(resource);
      }
      return finalResult;
    },
    [resource, dataSource, objectFields, runAction, runAggregate, holdingMutationEvents],
  );

  /** Write one record's prior values back, over the version the run left it at. */
  const restore = useCallback((id: string, values: Record<string, unknown>): Promise<unknown> => {
    const ifMatch = undoRef.current.versions.get(id);
    return ifMatch
      ? dataSource.update(resource, id, values, { ifMatch })
      : dataSource.update(resource, id, values);
  }, [resource, dataSource]);

  /**
   * Reverse the most recent `update` run by writing each record's prior values
   * back through `dataSource.update`. No-op (returns null) when the last run
   * was a delete/custom operation, when it wrote nothing, or when a prior
   * value of any record it wrote is not known: a partial restore must not
   * read as a full one.
   *
   * Each write names the version the run left the record at, so a record
   * someone changed since keeps those later values and is reported as not
   * undone (`changedSince`). A record whose version is not known goes out
   * without one, as every other Undo does.
   */
  const undo = useCallback(async (): Promise<BulkResult | null> => {
    const state = undoRef.current;
    if (state.undone || !isEveryPriorKnown(state)) return null;
    const ids = [...state.written];
    const total = ids.length;
    const errors: BulkRowError[] = [];
    let succeeded = 0;
    let failed = 0;

    setResult(null);
    setProgress({ total, done: 0, failed: 0, refused: 0, paused: 0, waiting: 0, inFlight: true });

    // One refresh for the whole replay, not one per reverted row.
    const settled = await holdingMutationEvents(() =>
      Promise.allSettled(
        ids.map(id => restore(id, state.prior.get(id)!)),
      ),
    );
    settled.forEach((res, idx) => {
      if (res.status === 'fulfilled') succeeded += 1;
      else {
        failed += 1;
        const userMessage = declaredUserMessage(res.reason);
        errors.push({
          id: ids[idx],
          error: res.reason instanceof Error ? res.reason.message : String(res.reason),
          ...(userMessage !== null ? { userMessage } : {}),
          ...(isConcurrentUpdateError(res.reason) ? { changedSince: true as const } : {}),
        });
      }
    });

    const undoResult: BulkResult = { total, succeeded, failed, errors };
    // Undoing twice would re-apply the old values against rows that have
    // already been reverted, so the undo is spent. The prior values stay: a
    // row that could not be restored is retried from them.
    state.undone = true;
    setUndoable(false);
    setProgress({ total, done: succeeded, failed, refused: 0, paused: 0, waiting: 0, inFlight: false });
    setResult(undoResult);
    // A restored relation moves the record back under its old parent.
    if (succeeded > 0) RelatedCountStore.invalidate(resource);
    return undoResult;
  }, [resource, restore, holdingMutationEvents]);

  /**
   * Re-attempt a single previously-failed row using the same operation +
   * params as the original run. After an undo, the failed rows are the ones it
   * could not restore, and the retry is that restore, never the change the
   * person has just taken back. Returns true on success. A refused row is not
   * offered for retry (the dialog lists it apart, with no button): it was a
   * deliberate answer, not a transient failure. Nor is a paused or waiting
   * row: its run goes on later, and a re-run would start a second one.
   */
  const retry = useCallback(
    async (rowId: string): Promise<boolean> => {
      const last = lastRunRef.current;
      if (!last) return false;
      const row = last.rows.find(r => String(r.id ?? '') === rowId);
      if (!row) return false;
      const patch = normalizeMultiValuePatch(
        { ...(last.def.patch ?? {}), ...last.params },
        objectFields,
      );
      try {
        switch (last.def.operation) {
          case 'delete':
            await dataSource.delete(resource, rowId);
            break;
          case 'update': {
            const state = undoRef.current;
            if (state.undone) {
              const values = state.prior.get(rowId);
              if (!values) return false;
              await restore(rowId, values);
              break;
            }
            keepVersion(state.versions, rowId, await dataSource.update(resource, rowId, patch));
            // The run has now written this row too, so Undo covers it.
            state.written.add(rowId);
            setUndoable(isEveryPriorKnown(state));
            break;
          }
          case 'custom':
            // An aggregate run is a single all-or-nothing call — there is no
            // per-row slice to re-attempt. Re-running the whole action is the
            // retry (a total failure keeps the selection for exactly that).
            if (last.def.execution === 'aggregate') return false;
            // A promoted def re-dispatches the action for real; a plain callout
            // def has nothing to retry, so it reports success unchanged.
            if (!last.def.actionDef || !runAction) return true;
            {
              const verdict = await runAction(last.def, row, { ...last.params });
              if (verdict?.refusal) {
                // The re-run was refused: the row moves from failed to
                // refused, with this answer's sentence, and is no success.
                const message = verdict.refusal.message;
                setResult(prev => {
                  if (!prev) return prev;
                  return {
                    ...prev,
                    errors: prev.errors.filter(e => e.id !== rowId),
                    failed: Math.max(0, prev.failed - 1),
                    refused: [...(prev.refused ?? []).filter(r => r.id !== rowId), { id: rowId, message }],
                  };
                });
                return false;
              }
              if (verdict?.paused) {
                // The re-run paused at a screen: the row moves from failed to
                // waiting, and is no success until its screen is answered.
                setResult(prev => {
                  if (!prev) return prev;
                  return {
                    ...prev,
                    errors: prev.errors.filter(e => e.id !== rowId),
                    failed: Math.max(0, prev.failed - 1),
                    paused: [...(prev.paused ?? []).filter(p => p.id !== rowId), { id: rowId }],
                  };
                });
                return false;
              }
              if (verdict?.waiting) {
                // Nor is it one while the re-run waits for a timer or an approval.
                setResult(prev => {
                  if (!prev) return prev;
                  return {
                    ...prev,
                    errors: prev.errors.filter(e => e.id !== rowId),
                    failed: Math.max(0, prev.failed - 1),
                    waiting: [...(prev.waiting ?? []).filter(w => w.id !== rowId), { id: rowId }],
                  };
                });
                return false;
              }
            }
            break;
          default:
            return false;
        }
        // Drop this row from the result's errors list — caller updates the
        // outer result so the UI reflects the new state.
        setResult(prev => {
          if (!prev) return prev;
          const errors = prev.errors.filter(e => e.id !== rowId);
          return {
            ...prev,
            errors,
            succeeded: prev.succeeded + 1,
            failed: Math.max(0, prev.failed - 1),
          };
        });
        RelatedCountStore.invalidate(resource);
        return true;
      } catch (e) {
        if (undoRef.current.undone && isConcurrentUpdateError(e)) {
          // Someone changed the record while its restore waited for a retry.
          setResult(prev => prev && {
            ...prev,
            errors: prev.errors.map(row => (row.id === rowId ? { ...row, changedSince: true } : row)),
          });
        }
        return false;
      }
    },
    [resource, dataSource, objectFields, runAction, restore],
  );

  return { run, undo, undoable, retry, progress, result, reset };
}
