// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { PluginContext } from '@objectstack/core';
import { ExpressionEngine } from '@objectstack/formula';
import { handedOnVariable, placeOfSlot } from '@objectstack/metadata-core';
import { defineActionDescriptor, isExpressionEnvelopeShaped, MapConfigSchema } from '@objectstack/spec/automation';
import type { MapConfigParsed } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import type { AutomationEngine } from '../engine.js';
import { celScope } from '../dag-traversal.js';
import { refuseNode } from '../guard-refusal.js';
import { stepContinuesOnError } from '../continue-on-error.js';
import { takeChildRunFailure } from '../child-run-failure.js';
import { foldWriteReports, type WriteReports } from '../run-refused-writes.js';
import { carriedRefusalOfResult } from '../inner-refusal.js';
import { parseNodeConfig } from './parse-config.js';
import { childStartRefusedResult } from '../child-flow-start-admission.js';
import type { HandedOn } from '../handed-on-record-ids.js';
import { rowIdOf } from '../supplier-record-reads.js';
import { collectionNotAList, resolveCollectionSlot, resolveValueSlotMap } from './value-slot-map.js';

/** Hard cap on map fan-out — turns a runaway collection into a clean error. */
const MAX_MAP_ITEMS = 10_000;

/** What an item holds under `id`, or `undefined` where it has no such key: it is just data then. */
function idOf(item: unknown): { id: unknown } | undefined {
  return item !== null && typeof item === 'object' && 'id' in item ? { id: item.id } : undefined;
}

/**
 * [#27971] The result a `map` records in an item's slot when that item's run was
 * cancelled (`cancelRun`) while the map waited on it, and the map's own run is
 * then resumed. The item keeps its position, so `results[i]` is still item `i`;
 * the marker is never a run or a success, and `count` leaves it out.
 *
 * Closed and `$`-keyed: a child flow's output keys are its output variable
 * names, which never start with `$`, so no item output can look like it.
 * Downstream nodes read it where they read the results:
 * `results[i]['$status'] == 'cancelled'`.
 */
export interface MapItemCancelledMarker {
  readonly $status: 'cancelled';
  /** The item's cancelled run, as its run history records it. */
  readonly $itemRunId: string;
}

/**
 * The value a FAILED item keeps in the map's results, in a flow that goes on
 * after a failed step (`errorHandling.strategy: 'continue_on_error'`). The
 * sibling of {@link MapItemCancelledMarker}: the item's slot stays, its run
 * history says what went wrong, and a step after the map reads
 * `results[i]['$status'] == 'failed'`.
 */
export interface MapItemFailedMarker {
  readonly $status: 'failed';
  /** The item's failed run, as its run history records it. */
  readonly $itemRunId: string;
}

/** Whether a recorded result is the {@link MapItemFailedMarker}. */
export function isMapItemFailedMarker(value: unknown): value is MapItemFailedMarker {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const marker = value as Record<string, unknown>;
  return Object.keys(value).length === 2 && marker.$status === 'failed' && typeof marker.$itemRunId === 'string';
}

/** Whether a recorded result is the {@link MapItemCancelledMarker}. */
export function isMapItemCancelledMarker(value: unknown): value is MapItemCancelledMarker {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  const marker = value as Record<string, unknown>;
  return keys.length === 2 && marker.$status === 'cancelled' && typeof marker.$itemRunId === 'string';
}

/**
 * The handoff variable the resume gate sets, on the map node, when it lets a
 * resume continue past a cancelled item: `<nodeId>.$mapItemCancelled` holds the
 * cancelled item run id. Engine-owned like `$mapItemDone`; a caller cannot write it.
 */
export function mapItemCancelledVariable(nodeId: string): string {
  return `${nodeId}.$mapItemCancelled`;
}

/**
 * `map` built-in node — **sequential multi-instance** (ADR-0037 Track A2).
 *
 * Runs a per-item **subflow** for each element of a collection, **one item at a
 * time**, and continues once every item's subflow has completed — collecting
 * each result into `config.outputVariable`. Unlike `loop` (whose body region
 * runs synchronously and cannot pause), each item here is a full child run, so
 * the per-item subflow **may durably pause** (an `approval` / `screen` /
 * `wait`). This is the worked "batch approval" shape: *approve each item in
 * turn, then continue.*
 *
 * Mechanism (no token tree — one program counter, ADR-0037):
 *  - The node tracks its progress in flow variables (`${nodeId}.$mapState`),
 *    for the duration of ONE execution of the collection. The key is written
 *    when an item pauses (the durable-pause path re-reads it on re-entry) and
 *    removed once the collection is exhausted — a region runs in the
 *    ENCLOSING scope, so state that outlived the node was read back as
 *    progress by the next entry to it (#15616).
 *  - For item *k* it invokes `config.flowName` via `engine.execute`, tagging the
 *    child run with `$parentRunId` + `$parentMapNode` so the engine knows to
 *    bubble the child's completion **back into this node** (not past it).
 *  - If the child completes synchronously, the result is recorded and the loop
 *    advances inline. If the child **pauses**, the parent suspends at this node
 *    (`correlation: 'map:<childRunId>'`); when the child later completes, the
 *    engine **re-enters** this node (it reads `$mapItemOutput` / `$mapItemDone`,
 *    records the item, and starts the next). A child that fails after its pause
 *    re-enters it too, when this step takes the failure (`child-run-failure.ts`).
 *
 * Each item's child flow admits the acting user against the child's
 * `requiredPermissions`, as a door that starts a flow by name does: asked once
 * per entry, before the entry starts its first item, so a user missing a named
 * capability fails the step and no item's child starts
 * (`child-flow-start-admission.ts`).
 *
 * v1 is **sequential and fail-fast**: items run in order; the first item whose
 * subflow fails fails the map. In a flow that goes on after a failed step
 * (`errorHandling.strategy: 'continue_on_error'`) the item keeps its slot with a
 * {@link MapItemFailedMarker} and the next item runs. Concurrent fan-out + partial aggregation is a
 * deliberate follow-up (ADR-0037 — needs N:1 aggregation + serialization).
 */
export function registerMapNode(engine: AutomationEngine, ctx: PluginContext): void {
  engine.registerNodeExecutor({
    type: 'map',
    descriptor: defineActionDescriptor({
      type: 'map',
      version: '1.0.0',
      name: 'Map',
      description: 'Run a per-item subflow for each element of a collection, one at a time (each item may pause).',
      icon: 'list-check',
      category: 'logic',
      source: 'builtin',
      // Each item's subflow may pause, so the map suspends and resumes per item.
      supportsPause: true,  // (`isAsync` stood here — retired in #6748, ADR-0049: nothing read it)
      // As with `subflow`, `'any'` here is not the authority that applies: the
      // #3801 gate follows the `map:` correlation to the in-flight item's child
      // run and judges that node instead — judging the loop rather than the item
      // is precisely the hole #3853 closed. Stated rather than inherited (#5561).
      resumeAuthority: 'any',
      // Structured config form for the flow designer (ADR-0018). Mirrors the
      // objectui hardcoded `map` field group field-for-field, so the online
      // (schema-driven) form matches the offline one (objectui #2670 Phase 3 /
      // #3304). `map` is the one previously-schemaless node whose fields are all
      // scalars / typed references — no `keyValue` map, no virtual columns — so
      // it maps cleanly through `jsonSchemaToFlowFields` with zero regression.
      configSchema: {
        type: 'object',
        properties: {
          // [#19939] A `value` slot whose literal is a list — the same marker
          // and rationale as `loop.collection`. The marker rides here, not on
          // `MapConfigSchema.collection` (which the ratchet also reads, through
          // `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`), so one channel declares it.
          collection: { title: 'Collection', description: 'The list to process, one item at a time: a CEL value envelope evaluated to a list in the run\'s scope (e.g. { dialect: \'cel\', source: \'items\' }), or an inline array of the items.', xExpression: 'value' },
          flowName: { type: 'string', title: 'Per-item flow', description: 'Subflow run for each item — it may pause (e.g. an approval).', xRef: { kind: 'flow' } },
          iteratorVariable: { type: 'string', title: 'Item variable' },
          // Declared in #4045 — both read by the executor, neither offered by
          // any form (online or offline) until now.
          indexVariable: { type: 'string', title: 'Index variable', description: 'Optional variable holding the current zero-based index.' },
          itemObject: { type: 'string', title: 'Item object', description: 'When the items are records, the object whose stored row, found by the item’s id, is the child’s record. Without it an item is data and the child has no record.', xRef: { kind: 'object' } },
          // [#19939] A value slot per key: the marker rides the spec Zod
          // (`MapConfigSchema.input`, reaching the expression ledger through
          // `LEDGER_DECLARED_NODE_CONFIG_SCHEMAS`), so this stays the open map
          // the Studio keyValue editor renders, like the CRUD `fields`.
          input: { type: 'object', additionalProperties: true, title: 'Item input', description: 'Params passed to each item’s subflow: each value a CEL value envelope evaluated per item (the item variable is in scope), or a literal.' },
          outputVariable: { type: 'string', title: 'Output variable', description: 'Each item’s subflow output, collected in order. An item whose run was cancelled keeps its slot as { $status: \'cancelled\', $itemRunId }; one that failed, in a flow that goes on after a failed step, as { $status: \'failed\', $itemRunId }.' },
        },
        required: ['collection', 'flowName'],
      },
    }),
    async execute(node, variables, context) {
      // The undeclared `flow` alias this used to accept via a bare `??` has
      // graduated into the ADR-0087 D2 conversion layer as
      // 'flow-node-map-flow-alias' (#4045), rewritten at load — including the
      // `registerFlow` rehydration seam — so the parse sees only the canonical
      // key (PD #12: no consumer-side fallbacks). `collection` arrives as a CEL
      // value envelope or an inline array (#19939: a string is refused here).
      const parsed = parseNodeConfig<MapConfigParsed>('map', node.id, MapConfigSchema, node.config);
      if (!parsed.ok) return parsed.refusal;
      const cfg = parsed.config;
      const flowName = cfg.flowName;
      const failedItem = takeChildRunFailure(variables, node.id);
      if (!flowName) {
        return refuseNode(`map '${node.id}': config.flowName (the per-item subflow) is required`);
      }

      // `|| 'item'` beyond the contract default: an authored EMPTY string still
      // falls back (the default only fires on absence).
      const iteratorVariable = cfg.iteratorVariable || 'item';
      const indexVariable = cfg.indexVariable || undefined;
      const outVar = cfg.outputVariable || undefined;

      // [#19939] The collection is a `value` slot whose literal is a list (the
      // contract a `loop` shares): a CEL value envelope evaluated in the run's
      // scope — on every entry, a re-entry after a paused item included, as
      // the template was — or an inline array, iterated as written. A string
      // never reaches here: a bare variable name, which this executor never
      // read (the interpolator handed the name back and the node failed), is
      // refused by the parse above with a `{token}`.
      const collection = resolveCollectionSlot(engine, cfg.collection, variables, context ?? ({} as AutomationContext));
      if (!Array.isArray(collection)) {
        return { success: false, error: `map '${node.id}': ${collectionNotAList(cfg.collection, collection)}` };
      }
      if (collection.length > MAX_MAP_ITEMS) {
        return { success: false, error: `map '${node.id}': collection length ${collection.length} exceeds the ${MAX_MAP_ITEMS} cap` };
      }

      // ── Progress state, carried across re-entries in the variable map. ──
      const stateKey = `${node.id}.$mapState`;
      const state = (variables.get(stateKey) as { started: number; results: unknown[] } | undefined) ?? {
        started: 0,
        results: [],
      };

      // Re-entry: the previously-started item's subflow just completed (the
      // engine bubbled its output here). Record it and clear the handoff vars.
      if (variables.get(`${node.id}.$mapItemDone`) === true) {
        state.results.push(variables.get(`${node.id}.$mapItemOutput`) ?? null);
        variables.delete(`${node.id}.$mapItemDone`);
        variables.delete(`${node.id}.$mapItemOutput`);
      }
      // [#27971] Re-entry past an item whose run was cancelled: the resume gate
      // read `cancelled` in that run's history and says so here. The item keeps
      // its slot with the marker, not an output — nothing ran, so no totals move.
      const cancelledItemRunId = variables.get(mapItemCancelledVariable(node.id));
      if (typeof cancelledItemRunId === 'string' && cancelledItemRunId) {
        const marker: MapItemCancelledMarker = { $status: 'cancelled', $itemRunId: cancelledItemRunId };
        state.results.push(marker);
      }
      variables.delete(mapItemCancelledVariable(node.id));
      // Re-entry past an item that paused and then failed: judged as an item
      // that fails inside its call is, below. The batch either goes on, and the
      // item keeps its slot, or ends here, and a later entry starts it afresh.
      if (failedItem) {
        if (!stepContinuesOnError(variables)) {
          variables.delete(stateKey);
          return {
            success: false,
            error: `map '${node.id}': item ${state.started - 1} (subflow '${flowName}') failed: ${failedItem.error}`,
            ...carriedRefusalOfResult(failedItem),
            childRunIds: [failedItem.runId],
          };
        }
        const marker: MapItemFailedMarker = { $status: 'failed', $itemRunId: failedItem.runId };
        state.results.push(marker);
      }

      const parentRunId = variables.get('$runId');

      // #4354 — totals of the items completed SYNCHRONOUSLY during THIS entry.
      // Per-entry, not cumulative: the node re-runs (and logs a fresh step) on
      // every re-entry, so a running total would be counted once per item. An
      // item that PAUSED is credited to this entry's step by the engine when its
      // child run bubbles back (`RunModule#creditChildRun`).
      let selected = 0;
      let acted = 0;
      let unmeasured = false;
      // #15617 — the contained failures of the items that COMPLETED during this
      // entry, on their own rule (see the three exits below). `tracked` is the
      // presence bit the other totals do not need: `ExecutionStepMetrics`
      // declares an absent `failures` as "delegated nothing, or the child
      // tracked no count", never zero, so an entry that ran no item — or only
      // items recorded before the count existed — reports nothing here rather
      // than a `0` that would claim a measurement nobody took.
      let failures = failedItem ? 1 : 0;
      let failuresTracked = failedItem !== undefined;
      const rolledFailures = (): { failures?: number } => (failuresTracked ? { failures } : {});
      // #33019 — the drop events of the items that COMPLETED during this
      // entry, rolled onto this step beside their totals and through the one
      // fold, so the parent's answer (`AutomationResult.droppedFields`, folded
      // from its steps) names a value an item's write did not store. Same
      // per-entry rule as the totals: a PAUSED item's drops are credited to
      // this step by the engine when its run bubbles back
      // (`RunModule#creditChildRun`). The records an item's steps were refused
      // (`refusedWrites`) go the same way. A failed item's answer carries
      // neither.
      const itemReports: WriteReports[] = [];
      // [ADR-0162 Execution item 8] The item runs THIS entry started, in order,
      // on every exit: the engine copies them onto this entry's step
      // (`childRunIds`), where a reader of the parent's log finds each one.
      // An item that started no run, and an item paused with no run id, add
      // none.
      const startedRuns: string[] = [];
      const rolledRuns = (): { childRunIds?: string[] } => (startedRuns.length > 0 ? { childRunIds: [...startedRuns] } : {});
      const rolledReports = (): WriteReports => foldWriteReports(itemReports);

      // The child's `requiredPermissions`, asked of the acting user before this
      // entry starts an item (`child-flow-start-admission.ts`). Once per entry:
      // every item of one entry starts with this context's identity, and a
      // re-entry after a paused item (a decision may have moved the acting
      // user) asks again. A refused start runs no item's child.
      if (state.started < collection.length) {
        const refused = await engine.childFlowStartRefusal(flowName, context);
        if (refused) return childStartRefusedResult(`map '${node.id}': subflow '${flowName}'`, refused);
      }

      // The items are records where the step names their object, and an input
      // may hand on a record's id: both are read in the scope of everybody whose
      // values can be in them (`../map-item-records.ts`,
      // `../handed-on-record-ids.ts`). The first entry reads for the whole list
      // before any item starts, so an item that may not run stops the step with
      // nothing done. An entry after a pause reads again, at each item's turn:
      // for one item first, then for twice as many each time the items before
      // them ran without a pause.
      const itemObject = cfg.itemObject || undefined;
      // Each item's `id` is read here, once for the entry, and handed on from here.
      const ids = collection.map(idOf);
      const handedOn = Object.entries(cfg.input ?? {}).flatMap(([name, slot]) =>
        (isExpressionEnvelopeShaped(slot) && (indexVariable === undefined || handedOnVariable(slot) !== indexVariable) ? [{ name, slot }] : []));
      const views = new Map<unknown, typeof variables>();
      const config = cfg as unknown as Record<string, unknown>;
      const { inputs, items: itemRows } = engine.calledFlowRecords({
        label: `map '${node.id}'`,
        flowName,
        config,
        ...(itemObject ? { itemObject } : {
          items: {
            ids: ids.map((own) => own?.id),
            inputs: handedOn.map(({ name }) => name),
            computed: handedOn.flatMap(({ name, slot }) => (placeOfSlot(slot) === undefined ? [name] : [])),
            config,
            evaluate: (name, idx, view, now) => {
              const scope = views.get(view) ?? views.set(view, new Map(Array.from(variables, ([key, value]) => [key, view(value)]))).get(view)!;
              scope.set(iteratorVariable, view(collection[idx]));
              if (indexVariable) scope.set(indexVariable, idx);
              const { source = '' } = (cfg.input as Record<string, { source?: string }>)[name]!;
              const answer = ExpressionEngine.evaluate({ dialect: 'cel', source }, { ...celScope(scope, context), now });
              if (!answer.ok) throw new Error(answer.error?.message);
              return answer.value;
            },
          },
        }),
      }, context);
      let loadedFrom = state.started;
      let loadedTo = state.started;
      let ahead = state.started === 0 ? collection.length : 1;
      let loaded: ReadonlyMap<string, Record<string, unknown>> = new Map();
      let prepared: ReadonlyArray<Record<string, unknown>> = [];

      // An item that is a record goes on with the id its row was read by, as text.
      const itemAt = (idx: number): unknown => {
        const recordId = rowIdOf(ids[idx]?.id);
        return itemObject && recordId !== undefined ? { ...(collection[idx] as object), id: recordId } : collection[idx];
      };
      // [#19939] `input.*` is a value slot (#11182 ruling D), resolved once per
      // item with the item (and index) variable bound: an envelope is evaluated
      // in this scope and handed to the item's child flow as the raw value it
      // computes; every other value is a literal (`parseNodeConfig` above has
      // already refused a `{token}` of the retired dialect).
      const paramsIn = (scope: typeof variables): Record<string, unknown> =>
        resolveValueSlotMap(engine, cfg.input, scope, 'input', context ?? ({} as AutomationContext));
      const bind = (idx: number, scope: typeof variables): void => {
        scope.set(iteratorVariable, itemAt(idx));
        if (indexVariable) scope.set(indexVariable, idx);
      };
      const admitted = async (starts: readonly HandedOn[], rows: ReadonlyMap<string, Record<string, unknown>>) => {
        const answer = await inputs.admit(starts, itemObject ? { object: itemObject, ids: rows } : undefined);
        return 'refused' in answer ? answer : { rows, params: answer.params };
      };
      // The rows and the inputs of the items from `from` on. An input that
      // cannot be evaluated ends the list before its item, which faults at its
      // own turn.
      const prepare = async (from: number, to: number) => {
        const own = ids.slice(from, to);
        const read = itemRows ? await itemRows.load(own.flatMap((each) => (each ? [each.id] : []))) : { rows: new Map<string, Record<string, unknown>>() };
        if ('refused' in read) return read;
        const starts: HandedOn[] = [];
        const scope = new Map(variables);
        try {
          for (const at of own.keys()) {
            bind(from + at, scope);
            starts.push({ params: paramsIn(scope), item: from + at });
          }
        } catch (err) {
          if (starts.length > 0) return admitted(starts, read.rows);
          bind(from, variables);
          throw err;
        }
        return admitted(starts, read.rows);
      };

      // Drive items in order. Synchronous items advance inline; a pausing item
      // suspends the run and is resumed via re-entry.
      while (state.started < collection.length) {
        const idx = state.started;
        const recordId = rowIdOf(ids[idx]?.id);
        if (idx >= loadedTo) {
          const read = await prepare(idx, idx + ahead);
          if ('refused' in read) {
            // The items that ran before it keep their totals and reports, as before a failing item.
            variables.delete(stateKey);
            return {
              ...read.refused,
              metrics: { selected, acted, ...(unmeasured ? { unmeasuredEffect: true } : {}), ...rolledFailures() },
              ...rolledReports(),
              ...rolledRuns(),
            };
          }
          loaded = read.rows;
          prepared = read.params;
          loadedFrom = idx;
          loadedTo = idx + read.params.length;
          ahead *= 2;
        }
        // Bound for the steps after this one too, which read the last item that started.
        bind(idx, variables);
        const params = prepared[idx - loadedFrom]!;

        // When the step names the object of its items and the item has an id,
        // the stored row is the child's `record` + `object`, so a per-item
        // `approval` / `update_record` targets it: never what the item says
        // about it, whose other keys reach the child through `input`. Any
        // other item is data, passed via `params`: its child has no record,
        // and the parent's does not stand in for it.
        const record = recordId === undefined ? undefined : loaded.get(recordId);
        const { record: _record, object: _object, previous: _previous, ...inherited } = (context ?? {}) as AutomationContext;

        const childContext = {
          ...inherited,
          params,
          ...(record ? { record, object: itemObject } : {}),
          ...(parentRunId != null
            ? { $parentRunId: String(parentRunId), $parentMapNode: node.id }
            : {}),
        } as AutomationContext;
        // [#19846] The parent's `callerParamKeys` describes the PARENT's params
        // bag, not this item's mapped inputs — dropped, so the child carries no
        // signal and its screens infer (see `subflow-node.ts`).
        delete childContext.callerParamKeys;
        // The link of a `subflow` node that called THIS run is not the item's.
        delete (childContext as Record<string, unknown>).$parentNodeId;
        // [#28251] A child run is not started by the write that started this one,
        // so it never holds that write's save-notice channel.
        delete childContext.saveNotice;

        const child = await engine.execute(flowName, childContext);
        // A child that ended inside the call answers no `runId`: the engine
        // names the run it started for this context.
        const childRunId = child.runId ?? engine.runStartedFor(childContext);
        if (childRunId) startedRuns.push(String(childRunId));

        if (child.status === 'paused') {
          if (!child.runId) {
            return { success: false, error: `map '${node.id}': item ${idx} paused without a run id — cannot link the runs` };
          }
          // Mark this item started and suspend; the engine re-enters on bubble.
          state.started = idx + 1;
          variables.set(stateKey, state);
          return {
            success: true, suspend: true, correlation: `map:${child.runId}`,
            // The pausing item has done nothing yet; what rides out here is what
            // the items BEFORE it contained. The engine credits the pausing
            // item's own totals to this same step when its child run bubbles
            // back (`RunModule#creditChildRun`).
            metrics: { selected, acted, ...(unmeasured ? { unmeasuredEffect: true } : {}), ...rolledFailures() },
            ...rolledReports(),
            ...rolledRuns(),
          };
        }
        if (!child.success && child.status === 'failed' && childRunId && stepContinuesOnError(variables)) {
          // The flow goes on after a failed step, and an item is a step's worth
          // of work: the items after it still run. Only an item whose run
          // started and failed. A child flow that cannot start fails for every
          // item alike, and is this node's own failure below.
          const marker: MapItemFailedMarker = { $status: 'failed', $itemRunId: String(childRunId) };
          state.started = idx + 1;
          state.results.push(marker);
          selected += child.summary?.selected ?? 0;
          acted += child.summary?.acted ?? 0;
          if (child.summary?.unmeasured) unmeasured = true;
          // One failure, as a failed step counts one: the item's own count
          // stays on its run.
          failures += 1;
          failuresTracked = true;
          continue;
        }
        if (!child.success) {
          return {
            success: false,
            error: `map '${node.id}': item ${idx} (subflow '${flowName}') failed: ${child.error ?? 'unknown error'}`,
            // The failing item's refusal, carried beside the re-worded `error`
            // (`inner-refusal.ts`); `{}` for a child that met none. The batch
            // stops here, so it is this — the first failing — item's.
            ...carriedRefusalOfResult(child),
            // Items that already succeeded wrote real rows; a later item's
            // failure must not erase them from the run's totals — and the
            // failing item's own writes count too, for the same reason.
            //
            // ⛔ `failures` is the one total that does NOT take the failing
            // item's contribution (#15617): a child that FAILED is THIS step's
            // own failure, counted once through `nodes[].failures`, and its own
            // `failed` — contained and fatal alike — stays on its run row.
            // Rolling it up would count one loss twice. The items that already
            // completed keep theirs, which is what the accumulator holds.
            metrics: {
              selected: selected + (child.summary?.selected ?? 0),
              acted: acted + (child.summary?.acted ?? 0),
              ...(unmeasured || child.summary?.unmeasured ? { unmeasuredEffect: true } : {}),
              ...rolledFailures(),
            },
            // The items that completed before it keep their reports too: a
            // `try_catch` or `fault` edge that contains this failure lets the
            // run complete, and its answer folds this step.
            ...rolledReports(),
            ...rolledRuns(),
          };
        }
        if (child.status === 'refused') {
          // [#18555] This item's child REFUSED — an `end` inside it declared
          // `outcome: 'refused'`, a successful evaluation that says NO. The
          // identical hole #18110 describes for `subflow`, in this second file:
          // until this arm existed a refusing item fell through the synchronous
          // completion below, its output was pushed into `state.results`, the
          // batch carried on to the NEXT item, and the parent recorded
          // `completed` and fired its own `successMessage`. For a `map` that is
          // the worked "approve each row" shape answering *no* on row 3 and
          // approving rows 4..n anyway — fail-open, and finishing green.
          //
          // ⛔ Not the failure arm above: a refusal is not a failure (⛔ no
          // retry budget, ⛔ no `fault` routing, ⛔ not counted in
          // `nodes[].failures`), and ⛔ not `state.results`: this item did not
          // produce a result, it declined. The engine throws the refusal signal
          // only after this step and these `metrics` are already in the run
          // log, so the batch's #4354 totals survive the refusal.
          //
          // The totals are the COMPLETION rule, ⛔ not the failure one: the
          // items that already ran keep theirs, and the refusing item's own
          // `selected` / `acted` / `unmeasured` / `failed` roll up too, because
          // a child that refused did not fail — nothing counts its `failed`
          // a second time through `nodes[].failures` the way a failed child's
          // would be. A refusing child really can have written rows before it
          // said no.
          //
          // ⛔ The progress state is not advanced and not deleted: the run is
          // terminating, nothing resumes it, and `started` is the resume
          // program counter — moving it would claim this item completed.
          // What the refusing item's own steps reported counts too: it did not fail.
          itemReports.push(child);
          return {
            success: true,
            refuse: true,
            refusalMessage: child.refusalMessage,
            metrics: {
              selected: selected + (child.summary?.selected ?? 0),
              acted: acted + (child.summary?.acted ?? 0),
              ...(unmeasured || child.summary?.unmeasured ? { unmeasuredEffect: true } : {}),
              ...(child.summary?.failed !== undefined
                ? { failures: failures + child.summary.failed }
                : rolledFailures()),
            },
            ...rolledReports(),
            ...rolledRuns(),
          };
        }
        // Synchronous completion — record and advance.
        state.started = idx + 1;
        state.results.push(child.output ?? null);
        selected += child.summary?.selected ?? 0;
        acted += child.summary?.acted ?? 0;
        // One uncountable effect anywhere in the batch makes the batch's
        // `acted` incomplete — the flag rides out with this entry's metrics.
        if (child.summary?.unmeasured) unmeasured = true;
        itemReports.push(child);
        // #15617 — this item went on and contained its failures, so they are
        // this run's to answer for. `undefined` is "the child tracked no
        // count", so it neither adds nor flips the presence bit.
        if (child.summary?.failed !== undefined) {
          failures += child.summary.failed;
          failuresTracked = true;
        }
      }

      // All items done — the collection is exhausted, so this is the node's
      // LAST entry for it. Drop the progress state: its lifetime is one
      // execution of the collection, not the enclosing scope's (#15616).
      //
      // A structured region — a `loop` body, a `try_catch` / `parallel` branch —
      // runs in the ENCLOSING variable scope by construction (`runRegion` is
      // handed the caller's map, so the iterator variable and body mutations
      // stay visible). State left behind here therefore outlived this node's own
      // execution and was read back as progress by the NEXT entry to it: a `map`
      // in a `loop` body ran its collection on iteration 1 and found
      // `started === collection.length` on every iteration after — 5 iterations
      // x 2 items produced 2 child runs, every map step reported `success`, and
      // the run finished `completed` with `failed = 0`. Silent partial work,
      // invisible to the very counter built to expose the class (#14456).
      //
      // ⛔ NOT the `set` in the suspend arm above, and ⛔ not an unconditional
      // delete on entry. That write IS the durable-pause mechanism:
      // `resumeInternal` rebuilds the scope with
      // `new Map(Object.entries(run.variables))` from the snapshot taken at the
      // suspend, so it is the ONLY write to this key a resume can ever read.
      // Remove it and a resumed map restarts at item 0, re-running every item
      // that already ran. Two writes, two lifetimes — only this one is terminal.
      variables.delete(stateKey);
      if (outVar) variables.set(outVar, state.results);
      return {
        success: true,
        // `count` is the items that RAN to their end: a cancelled or failed
        // item's marker holds its slot in `results` and is not counted (#27971).
        output: { results: state.results, count: state.results.filter(r => !isMapItemCancelledMarker(r) && !isMapItemFailedMarker(r)).length },
        metrics: { selected, acted, ...(unmeasured ? { unmeasuredEffect: true } : {}), ...rolledFailures() },
        ...rolledReports(),
        ...rolledRuns(),
      };
    },
  });

  ctx.logger.info('[Map Node] 1 built-in node executor registered');
}
