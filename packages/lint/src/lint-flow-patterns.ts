// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Build-time lint for flow authoring ANTI-PATTERNS — metadata that is valid
 * (passes schema + expression checks) but is semantically a footgun at runtime.
 * Most are emitted as WARNINGS: they guide the author (very often an AI
 * generating templates) toward the robust pattern without failing the build on
 * a technically-legal construct.
 *
 * A finding carrying `severity: 'error'` FAILS the build. The bar is: **no
 * reading of the author's metadata does what it says, deterministically, on
 * every run.** Warning about such a shape is just a slower way of finding out.
 * That covers two kinds, and only these:
 *
 *  - **The runtime refuses.** {@link FLOW_RUNAS_UNSCOPED} — a user-less trigger
 *    with `runAs:'user'` has no identity to scope to, so the data operation is
 *    refused outright (#3760).
 *    {@link FLOW_APPROVAL_REVISE_TARGET_NOT_SERVICE_OWNED} — a `revise` edge
 *    into anything but the service-owned revise window is refused by
 *    `ApprovalService.sendBack` before it mutates anything, so the branch can
 *    never run; and the shape it replaces was a pause anyone holding the run id
 *    could resume (#3823, amended ADR-0044).
 *  - **The declaration is inert and the route silently differs from what is
 *    written.** {@link FLOW_BRANCH_LABEL_UNMATCHED} — a decision computes a
 *    branch no out-edge carries, so the branch is discarded and every out-edge
 *    is considered instead. {@link FLOW_DEFAULT_EDGE_WITH_CONDITION} — an edge
 *    that is both the default and conditional; the condition wins and the
 *    marker routes nothing. Neither *fails*; both are wrong every time, and
 *    silently, which is worse (#4414).
 *
 * The bar is deliberately about *provability*, not severity of consequence. A
 * shape with a legitimate reading stays a warning even when it is usually a
 * mistake — {@link FLOW_DECISION_UNCONDITIONAL_BRANCH} covers a guard that does
 * not guard AND a decision that declares no branching at all, yet a decision
 * with one guarded and one unconditional out-edge is a legal "maybe notify,
 * always continue" fan-out, an all-unconditional one is that same fan-out under
 * a mis-chosen node type rather than a route that is broken, and
 * {@link FLOW_MULTIPLE_DEFAULT_EDGES} can genuinely mean "when nothing matched,
 * do both". Failing a customer's build on a shape we cannot prove wrong is a
 * worse trade than letting the warning be ignored.
 *
 * #5482 — the declared WHOLE-OBJECT write. A `delete_record`/`update_record`
 * with `multi: true` and no filter condition empties (or rewrites) the object on
 * every run. It stays a warning under the bar above — the engine's own dispatch
 * table grants "bulk intent, no predicate" on purpose, so the shape has a
 * legitimate reading — but before this rule the author's only feedback was the
 * step's `acted` count, after the rows were gone. See
 * {@link scanUnboundedBulkWrites}, including why it is not a second copy of the
 * #3810 run-time erased-condition guard.
 *
 * #1874 — time-relative rules via record-change date-EQUALITY. A start-node
 * trigger condition like `end_date == daysFromNow(60)` on a `record-*` trigger
 * only fires if the record happens to be written on that exact day; the robust
 * shape is a daily SCHEDULE trigger + a range query. We flag the equality form
 * specifically (range operators `>=`/`<=` are not flagged — they're the building
 * block of the correct pattern), keeping false positives near zero.
 *
 * commit 8ed9c54b4 / #14394 — per-iteration containment, as a PAIR of rules. A `loop`
 * body has no error handling of its own: `loop-node.ts` iterates with a bare
 * `await`, so the first item whose node fails ends the entire run and every
 * later item goes unprocessed, silently. The containment spelling exists and was
 * measured to work — `loop { body: [ try_catch { try, catch } ] }` processed all
 * 5 rows of a sweep whose 3rd row fails — but it is undiscoverable, and its
 * near-miss form fails *identically to no wrapper at all*: with `catch` omitted
 * the container fails through (`try-catch-node.ts:190`). So
 * {@link FLOW_LOOP_BODY_UNCONTAINED} names the uncontained body and
 * {@link FLOW_TRY_CATCH_WITHOUT_CATCH} names the wrapper that contains nothing,
 * and they divide one node between them: any enclosing `try_catch` counts as
 * containment for the first rule, so a catch-less one is reported once, by the
 * second, which is the rule that can name the missing key. Both stay warnings —
 * fail-fast on the first bad row, and retry-then-fail, are legitimate readings.
 *
 * ## Every graph in the flow, not just the top-level one (#5383)
 *
 * These rules used to read `flow.nodes` / `flow.edges` flat, so every one of
 * them was blind to anything authored inside an ADR-0031 container: a `loop`
 * body, a `parallel` branch, a `try_catch` try/catch. That is not a corner —
 * a per-item gate inside a sweep is the standard shape for a scheduled flow, and
 * it is exactly where the rules were needed. Measured in a real app (HotCRM):
 * 8 `decision` nodes carried the inert singular `config.condition` that
 * {@link FLOW_INERT_NODE_CONDITION} exists to catch, all 8 inside a `loop` body,
 * and `pnpm lint` reported none of them. The identical key on a TOP-LEVEL
 * decision in the same repo fired immediately — same key, same node type, only
 * the nesting depth differed. The blind spot also explains its own survival: the
 * gate visibly worked where it could see, so the top-level copies got cleaned up
 * and the nested ones read as approved.
 *
 * The fix is to iterate {@link collectFlowGraphs} — the same traversal the
 * engine's registration pass uses (`validateNodeConfigKeys`,
 * `validateFlowExpressions`) and that `validate-expressions.ts` already uses on
 * the author side — and to prefix each finding's `where` with
 * {@link FlowGraph.scope}, so a message still points at exactly one node
 * (`flow 'x' · loop 'sweep' body · node 'y' (decision)`).
 *
 * Two things about that walk are load-bearing here, not incidental:
 *
 *  - **nodes and edges stay PAIRED per region.** A region is a self-contained
 *    sub-graph: its edges join its own nodes, and no top-level edge reaches into
 *    it. Flattening every region into one node bag plus one edge bag would break
 *    the branch-routing family in both directions — a nested `decision`'s
 *    out-edges would be absent from the top-level edge list, so it would read as
 *    having none and be skipped outright (`outs.length === 0`), while two nodes
 *    in *different* regions sharing an id (ids are unique per graph, not per
 *    flow) would have their out-edges merged into one phantom fan-out. Each
 *    graph is therefore scanned against its own `edges`.
 *  - **a container's own config is read region-STRIPPED for the recursive
 *    scans.** {@link collectTemplateStrings} walks a node's config to its string
 *    leaves, and a container's config physically CONTAINS every descendant's.
 *    Before this change that produced a *mis-attributed* finding rather than a
 *    missing one: a `{{ }}` inside a loop body was reported against the `loop`
 *    node, the same failure mode `validate-flow-template-paths` had (#4380) —
 *    visible, but judged against the wrong node. Descending without stripping
 *    would have turned that into a DOUBLE report (once at the container, once at
 *    the node). Stripping the region slots moves each such finding onto the node
 *    that actually carries the string, and the count stays 1.
 *
 * Deliberately still flow-level, i.e. read off the top-level nodes only: the
 * start-node trigger rules. A trigger is a property of the flow, and a region has
 * an entry node, not a `start` — there is nothing one level down for them to read.
 *
 * ## The one rule whose VERDICT is flow-level but whose EVIDENCE is not (#5633)
 *
 * {@link FLOW_RUNAS_UNSCOPED} was the third case, and it is neither of the two
 * above. #5383 left it top-level-only on purpose — it is the family's only
 * build-GATING member, so widening it turns green builds red and deserved its own
 * change — and #5633 is that change. Its two halves sit at different altitudes:
 *
 *  - the **verdict** is flow-level and stays there. `flow.runAs` is one
 *    declaration and the trigger is the start node's, so a flow is either
 *    unscoped or it is not: one finding per flow, `where` = `flow 'x' · runAs`,
 *    never per region and never once per data node.
 *  - the **evidence** — "does this flow perform a data operation at all", the
 *    condition that makes `runAs` matter — is a question about the whole flow.
 *    A `loop` body is as much part of it as the top level, and the runtime agrees:
 *    `resolveRunAsIdentity` refuses a nested write for exactly the reason it
 *    refuses a top-level one (#3760). Nesting depth is not a property it consults.
 *
 * So {@link findDataNodeAnywhere} searches every graph while the finding stays
 * flow-level, and the region is named in the **message** rather than in `where`
 * (`its data node 'touch' (update_record), in loop 'loop_rows' body,`): `where`
 * says which declaration is wrong, the message says where to find the proof. A
 * top-level hit adds no region clause at all — pinned in the tests, since a
 * top-level finding is what most authors see.
 *
 * What this fixes is not a corner. Query a set, loop it, write per item is *the*
 * shape of a scheduled data flow, so the write is almost always the nested node —
 * and because this rule gates the build, the shape it was missing built clean and
 * then could not run at all. That is precisely what promoting it to `error`
 * (#3760) was for.
 *
 * #5693 rewrote how that same message names the identity — one wording true of
 * both authoring inputs instead of a branch on `flow.runAs` that no CLI command
 * could take. See {@link RUNAS_EFFECTIVE_IDENTITY}.
 */

import {
  APPROVAL_BRANCH_LABELS,
  APPROVAL_NODE_TYPE,
  APPROVAL_REASSIGN_NODE_TYPE,
  APPROVAL_REVISE_NODE_TYPE,
  collectFlowGraphs,
  FLOW_NODE_TEXT_SLOTS,
  FlowNodeAction,
  flowNodeTextSlotSources,
  flowNodeValueTemplateRefusals,
  isExpressionEnvelopeShaped,
  isFlowTextEnvelopeShaped,
  textSlotTemplateRefusal,
  VALUE_SLOT_TEMPLATE_REFUSAL,
} from '@objectstack/spec/automation';
import type { FlowNodeParsed, FlowEdgeParsed } from '@objectstack/spec/automation';
// [#15429] The decision's `mode` contract, parsed here so `os validate` and
// `registerFlow` refuse the same declaration with the same sentence.
import { DecisionConfigSchema } from '@objectstack/spec/automation';
// [#5659] The Filter Protocol's boolean identity reduction — the same predicate
// driver-sql, driver-mongodb and driver-memory execute. This linter asks it
// rather than hand-writing a fourth copy; see {@link filterCarriesNoCondition}.
import { reduceFilterVerdict } from '@objectstack/spec/data';
// The platform's one member reader — the reader the engine's own stored-expression
// pass names a row's inputs with (`storedExpressionReads`, objectql), so this
// rule and the engine cannot disagree about which spellings read a field.
import { analyzeRelationshipTraversals } from '@objectstack/formula';
import {
  stripRegions,
  ownRegionKeys,
  REGION_SLOTS,
  MAX_REGION_DEPTH,
  walkFlowNodes,
  flowNodeLabel,
  flowDisplayLabel,
} from './flow-walk.js';
import type { UserTextParams } from './finding-user-text.js';
import { objectsAsServed, recordsOf } from './object-graph.js';
import { scanApprovalRestore } from './lint-flow-approval-restore.js';
import { scanScreenOptionTypes } from './lint-flow-screen-options.js';

export interface FlowLintFinding {
  where: string;
  message: string;
  hint: string;
  rule: string;
  /**
   * `'error'` FAILS the build; `'warning'` (the default when absent) prints and
   * continues. Most rules here flag a technically-legal footgun and stay
   * advisory. A rule is only promoted to `'error'` when the shape it flags is a
   * *guaranteed* runtime failure — then a warning would just be a slower way of
   * finding out (#3760).
   *
   * `os build` and `os validate` both filter on this field, so promoting a rule
   * gates both surfaces at once — neither can report clean while the other
   * rejects the same stack (#3782).
   */
  severity?: 'error' | 'warning';
  /**
   * The finding's document path (`flows[0].nodes[2]`), when the rule placed it
   * on a node. Absent, the runtime gate's row spells the path as `where`, as
   * every finding here did before; present, a draft's `_diagnostics` entry
   * resolves onto that node, so the flow designer's Problems row selects it.
   */
  path?: string;
  /**
   * The names the finding's USER sentence interpolates, set only at push sites
   * whose rule has an entry in `lint-flow-patterns.user-text.ts`; see
   * `AuthoringFinding.userTextParams`. The builder-facing sentence names the
   * flow and its nodes by their labels; `where`, `message` and `hint` keep the
   * machine names for `os validate`, logs and AI authors.
   */
  userTextParams?: UserTextParams;
}

type AnyRec = Record<string, unknown>;

/**
 * Where a flow's nodes sit, for the findings that name one in a user sentence
 * and place it by path: the flow's display label, and each node's label and
 * document path, keyed by the node RECORD (the graph walk and the document walk
 * hand out the same objects). Built once per flow by {@link lintFlowPatterns}.
 */
interface FlowNodeSites {
  flowLabel: string;
  nodes: WeakMap<object, { label: string; path: string }>;
}

/** Extract the raw predicate source from a `condition` (string or Expression envelope). */
function conditionSource(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object' && typeof (raw as AnyRec).source === 'string') return (raw as AnyRec).source as string;
  return '';
}

const TIME_FNS = 'daysFromNow|daysAgo|today|now|date|datetime';
const TIME_FN_RE = new RegExp(`\\b(?:${TIME_FNS})\\s*\\(`);
// A time function adjacent to an equality operator, either side:
//   `end_date == daysFromNow(60)`  /  `today() != record.start`
const DATE_EQ = new RegExp(
  `(?:(?:${TIME_FNS})\\s*\\([^)]*\\)\\s*(?:==|!=))|(?:(?:==|!=)\\s*(?:${TIME_FNS})\\s*\\()`,
);

export const FLOW_TIME_RELATIVE_ANTIPATTERN = 'flow-time-relative-antipattern';
export const FLOW_DATE_EQUALITY_FILTER = 'flow-date-equality-filter';
export const FLOW_PHANTOM_AGGREGATION = 'flow-phantom-aggregation';
export const FLOW_DOUBLE_BRACE_INTERP = 'flow-double-brace-interpolation';
export const FLOW_BARE_DOLLAR_REF = 'flow-bare-dollar-reference';
export const FLOW_APPROVAL_REVISE_DEAD_END = 'flow-approval-revise-dead-end';
export const FLOW_APPROVAL_REVISE_UNMARKED_BACKEDGE = 'flow-approval-revise-unmarked-backedge';
export const FLOW_APPROVAL_REVISE_DISABLED = 'flow-approval-revise-disabled';
/**
 * #3823 — the `revise` edge targets a node that is not the service-owned revise
 * window. `error`: `ApprovalService.sendBack` refuses this metadata outright
 * (see {@link scanApprovalReviseLoops}).
 */
export const FLOW_APPROVAL_REVISE_TARGET_NOT_SERVICE_OWNED = 'flow-approval-revise-target-not-service-owned';
/**
 * #3760 — renamed from `flow-schedule-runas-unscoped`. The old id named the
 * *schedule*, which was never the boundary: the rule is about a trigger that
 * resolves NO USER, and a schedule is only the most obvious such trigger.
 */
export const FLOW_RUNAS_UNSCOPED = 'flow-runas-unscoped';
export const FLOW_ERROR_LABEL_NOT_FAULT = 'flow-error-label-not-fault';
/** #4414 — the four ways a decision's declared branching fails to route. */
export const FLOW_BRANCH_LABEL_UNMATCHED = 'flow-branch-label-unmatched';
export const FLOW_DECISION_UNCONDITIONAL_BRANCH = 'flow-decision-unconditional-branch';
export const FLOW_DEFAULT_EDGE_WITH_CONDITION = 'flow-default-edge-with-condition';
export const FLOW_MULTIPLE_DEFAULT_EDGES = 'flow-multiple-default-edges';
/** #4414 — `config.condition` on a node whose executor never reads it. */
export const FLOW_INERT_NODE_CONDITION = 'flow-inert-node-condition';
/**
 * A top-level node no edge path from the start node reaches: it never runs.
 * See {@link scanUnreachableNodes}.
 */
export const FLOW_NODE_UNREACHABLE = 'flow-node-unreachable';
/**
 * A flow whose top-level `nodes` hold no `start` node: it can never run, and
 * the automation engine refuses to register it. See {@link scanStartNodeMissing}.
 *
 * Named descriptor-first like the rest of the flow family
 * (`flow-<descriptor>-<verdict>`, the note on {@link FLOW_MULTI_WRITE_UNFILTERED}):
 * the descriptor is the start node, the verdict is that it is missing, as in
 * `flow-api-trigger-secret-missing`.
 */
export const FLOW_START_NODE_MISSING = 'flow-start-node-missing';
/**
 * An outbound call retried inline in a flow that runs after a record change
 * (ruling 6810500711, letter D). `error`: the automation engine refuses to
 * register the flow (`validateAfterSaveInlineRetry` in `service-automation`'s
 * `flow-registration-checks.ts`). See {@link scanAfterSaveInlineRetry}.
 */
export const FLOW_AFTER_SAVE_INLINE_RETRY = 'flow-after-save-inline-retry';
/**
 * #15429 — a `decision` `config.mode` the spec refuses: a value outside
 * `'exclusive' | 'inclusive'`, or a legal `mode` beside a non-empty
 * `conditions` list (ruling A on #20168). `error`: `registerFlow` refuses the
 * same declaration with the same sentence, so the flow can never arm.
 */
export const FLOW_DECISION_MODE_INVALID = 'flow-decision-mode-invalid';
/**
 * #15429 (ruling item 4) — a `decision` declaring `mode: 'inclusive'` with two
 * or more conditioned out-edges: every edge whose condition holds runs, so
 * where the conditions overlap more than one branch runs for one record.
 * Advisory — that is exactly what the declaration asks for, and the rule
 * cannot prove the conditions disjoint over CEL; it says what the shape does.
 */
export const FLOW_DECISION_INCLUSIVE_OVERLAP = 'flow-decision-inclusive-overlap';
/**
 * #5482 — a `delete_record` / `update_record` node that declares `multi: true`
 * and bounds it with NOTHING: the whole-object write, by declaration.
 *
 * Named descriptor-first per the family note on
 * `flow-time-relative-descriptor-invalid` in `validate-flow-trigger-readiness.ts`
 * (`flow-<descriptor>-<verdict>`, #5496): the descriptor is the
 * `multi` bulk declaration on a write node, the verdict is that no predicate
 * bounds it. See {@link scanUnboundedBulkWrites} for why this is a warning and
 * how it divides labour with the #3810 run-time guard.
 */
export const FLOW_MULTI_WRITE_UNFILTERED = 'flow-multi-write-unfiltered';
/**
 * An `update_record` node that declares `multi: true` and whose `fields` set an
 * input of a STORED computed field on the target object (a field that is not a
 * `formula` and declares an `expression`). One predicate update writes ONE
 * patch to every matched row, so the engine stores the computed value only
 * when it is the same on every row and otherwise refuses the whole update
 * (`VALIDATION_FAILED`, nothing written) — ADR-0058 Addendum II D3: a predicate
 * write is never split into single-row writes. See
 * {@link scanBulkUpdatesMovingStoredInputs}.
 *
 * Named descriptor-first like {@link FLOW_MULTI_WRITE_UNFILTERED}: the
 * descriptor is the `multi` update, the verdict is that it moves a stored
 * expression's input.
 */
export const FLOW_MULTI_UPDATE_MOVES_STORED_INPUT = 'flow-multi-update-moves-stored-input';
/**
 * commit 8ed9c54b4 / #14394 — a `loop` body that runs a node which can fail, with no
 * `try_catch` between the loop and that node. The first failing item kills the
 * whole sweep: `loop-node.ts:123-135` iterates with a bare `await` and no
 * `try`/`catch` anywhere in the file, so the body's failure propagates out of
 * the container and the remaining items are never processed.
 *
 * A **warning**, per the severity policy at the top of this file: a loop whose
 * body is deliberately allowed to die (fail fast on the first bad row) is a
 * legitimate reading, and the rule cannot prove the author did not mean it. What
 * it can do is make the choice visible at authoring time — today it is silent,
 * and the measured consequence is a 5-row sweep that processes 3 rows and
 * reports a run that "completed" nothing unusual.
 *
 * See {@link scanUncontainedLoopBodies} for the containment judgement, and
 * {@link FALLIBLE_NODE_TYPES} for what counts as fallible and why.
 */
export const FLOW_LOOP_BODY_UNCONTAINED = 'flow-loop-body-uncontained';
/**
 * commit 8ed9c54b4 / #14394 — the near-miss shape: a `try_catch` that declares no `catch`
 * region. `catch` is optional in the schema (`control-flow.zod.ts:315`) and
 * omitting it makes the container **fail** (`try-catch-node.ts:190`), so the
 * wrapped region dies exactly like an unwrapped one — measured side by side, the
 * no-`catch` run and the no-wrapper control produce identical output.
 *
 * This is the family's first target for the containment pair, not an extra: an
 * author who reaches for `try_catch` has recognised the hazard and stopped one
 * key short, and before this rule got **zero containment and zero diagnostics**.
 * A warning rather than an error under the same policy — a `retry`-only
 * `try_catch` (retry the region, then fail loudly) is a legitimate reading.
 *
 * See {@link scanTryCatchWithoutCatch}.
 */
export const FLOW_TRY_CATCH_WITHOUT_CATCH = 'flow-try-catch-without-catch';
/**
 * An `approval` node without one out-edge labelled `approve` and one labelled
 * `reject`. `error`: a decision goes on along the out-edge that carries its
 * label, matched exactly. Where the out-edges carry other labels the decision
 * is refused; where they carry none, either decision takes them all. A step that
 * approves with no approver (`onEmptyApprovers: 'auto_approve'`) makes no
 * request, so nothing is refused there: with no `approve` edge it takes every
 * out-edge. The way out of a revise window is judged with it: it carries the
 * label `resubmit`, or no out-edge of the window carries a label.
 * See {@link scanApprovalDecisionEdges}.
 */
export const FLOW_APPROVAL_DECISION_UNROUTED = 'flow-approval-decision-unrouted';
/**
 * An `http` node with no timer: no positive `config.timeoutMs` and no positive
 * node-level `timeoutMs`. `warning`: the run is held, not lost. See
 * {@link scanHttpTimeouts}.
 */
export const FLOW_HTTP_TIMEOUT_MISSING = 'flow-http-timeout-missing';
/** #35143 — an after-create and an after-update flow on one object running the same steps (advisory). */
export const FLOW_CREATE_UPDATE_PAIR = 'flow-create-update-pair';

/**
 * Node types that ship in the box. `config.condition` is only ever READ on the
 * `start` node (the trigger gate — `AutomationEngine.execute` and the trigger
 * bindings); every other builtin ignores it, so a predicate written there is a
 * guard that does not guard.
 *
 * Deliberately a closed list rather than "any node type": ADR-0018 keeps
 * `node.type` open so plugins can register their own, and a plugin executor is
 * free to declare and read `config.condition` from its own `configSchema`. We
 * can only prove the key is inert for the types we ship.
 *
 * Kept as a literal rather than imported from `FLOW_BUILTIN_NODE_TYPES` because
 * membership here means "we have read this executor and it ignores the key",
 * which is a stronger claim than "this id is built in" — a new builtin must be
 * checked, not silently inherited.
 */
const INERT_CONDITION_NODE_TYPES = new Set([
  'decision', 'assignment', 'loop', 'parallel', 'try_catch',
  'create_record', 'update_record', 'delete_record', 'get_record',
  'http', 'notify', 'script', 'screen', 'wait', 'subflow', 'map',
  'connector_action', 'approval', 'end',
  // [#28786] read: `save-notice-node.ts` parses `message` only
  // (`SaveNoticeConfigSchema`) and never looks at `condition`.
  'save_notice',
  // [#47724] read: `approval-reassign-node.ts` parses its own contract only.
  APPROVAL_REASSIGN_NODE_TYPE,
]);

/** Node types that perform a data operation — the ones `flow.runAs` governs (#1888). */
const DATA_NODE_TYPES = new Set([
  'get_record', 'create_record', 'update_record', 'delete_record',
  // [#47724] `approval-reassign-node.ts` resolves the same run identity
  // (`AutomationEngine.dataContextOf`) and is refused the same way without one.
  APPROVAL_REASSIGN_NODE_TYPE,
]);

/**
 * #14394 — node types whose executor can end a run: it returns `success: false`
 * (or throws) for a reason that is **not knowable at authoring time** — an
 * absent row, a refused write, a 500, a connector outage, a child flow that
 * died. These are the nodes {@link FLOW_LOOP_BODY_UNCONTAINED} judges a loop
 * body by.
 *
 * Membership means "we have READ this executor and found such a path", the same
 * stronger claim {@link INERT_CONDITION_NODE_TYPES} makes, and for the same
 * reason: `node.type` is an open namespace (ADR-0018), so a literal list is the
 * only honest one. Per-type, with the failure the reading found:
 *
 *  - `get_record` / `create_record` / `update_record` / `delete_record` — each
 *    wraps its ObjectQL call in `try`/`catch` and returns
 *    `success: false, error: '<op>(<object>) failed: …'`
 *    (`crud-nodes.ts:262, :359, :452, :515`).
 *  - `http` — a non-2xx (when `failOnError`), a timeout/abort, or a failed
 *    durable enqueue (`http-nodes.ts:208, :249-253`).
 *  - `notify` — no title, an empty resolved recipient set, or a delivery throw
 *    (`notify-node.ts:293, :300, :446`). The measured case commit 8ed9c54b4 records, exactly: one
 *    row with a null owner killed the sweep.
 *  - `connector_action` — a degraded connector, an unresolvable action, or a
 *    throwing call (`connector-nodes.ts:69, :76, :124`).
 *  - `script` — the named function is not registered on this host, or it threw
 *    (`screen-nodes.ts:250, :294`).
 *  - `subflow` — the child flow failed, or paused without a run id
 *    (`subflow-node.ts:118, :147`).
 *  - `map` — the collection did not resolve to an array, exceeded the item cap,
 *    or an item's child run failed (`map-node.ts:115, :118, :189`).
 *  - `approval` — invalid config, a missing `$runId` / object / record id in
 *    context, or a throwing request (`plugin-approvals/src/approval-node.ts:136,
 *    :145-147, :212`). Plugin-registered but in-box, and this file already
 *    imports its type constant for the ADR-0044 rules.
 *  - `save_notice` (#28786) — the run holds no write to answer (a leg resumed
 *    after a suspension, a subflow or map child), the trigger already closed the
 *    channel, or every `{{ }}` hole of the message rendered empty
 *    (`save-notice-node.ts:67, :94, :104`). Which of those a row hits is data,
 *    not authoring.
 *  - `approval_reassign` (#47724) — `to` came out empty, several people wait and
 *    no `from` says whose place moves, or the approvals service refused the
 *    hand-over (`plugin-approvals/src/approval-reassign-node.ts`).
 *
 * Deliberately **absent**, each also by reading the executor:
 *
 *  - `assignment`, `decision` — every path returns `success: true`
 *    (`logic-nodes.ts:76-78, :137-141`). `assignment` is also the documented
 *    minimal `catch` handler, so flagging it would warn about the fix.
 *  - `wait`, `screen` — they suspend (`success: true, suspend: true`) and have
 *    no failure return (`wait-node.ts:262, :284, :290`; `screen-nodes.ts:44-96`).
 *  - `start` / `end` — sentinels, and a region may not contain them at all.
 *  - `loop` / `parallel` / `try_catch` — containers. They do fail, but only
 *    *because* something inside them failed, so the walk descends to the leaf
 *    that carries the real failure instead of reporting the wrapper (which would
 *    also double-report).
 *  - **Every node type not in this list**, including plugin-registered ones. An
 *    unknown executor can certainly return `success: false`, so counting them
 *    fallible would be defensible for a warning — but it would flag nodes nobody
 *    here has read, and this family's precedent is that the list is a record of
 *    readings, not a guess. The cost is a false negative on a third-party node;
 *    the alternative is a false positive on every one of them.
 */
const FALLIBLE_NODE_TYPES: ReadonlySet<string> = new Set([
  'get_record', 'create_record', 'update_record', 'delete_record',
  'http', 'notify', 'connector_action', 'script', 'subflow', 'map',
  APPROVAL_NODE_TYPE, APPROVAL_REASSIGN_NODE_TYPE, 'save_notice',
]);

/**
 * The container that provides containment inside a loop body, and the config key
 * whose absence makes it provide none (#14394).
 *
 * Rule A treats **any** enclosing `try_catch` as containment — including one
 * with no `catch`, which contains nothing. That is deliberate division of
 * labour, not an oversight: the catch-less container is reported once, by
 * {@link FLOW_TRY_CATCH_WITHOUT_CATCH}, naming the one key that fixes it.
 * Reporting it from both rules would tell an author who wrapped their node that
 * they must wrap it, which is the one thing they did do.
 */
const TRY_CATCH_NODE_TYPE = 'try_catch';
const LOOP_NODE_TYPE = 'loop';

/**
 * How {@link FLOW_RUNAS_UNSCOPED} names the identity the run would use — ONE
 * wording, true whether the author wrote `runAs:'user'` or wrote nothing (#5693).
 *
 * It replaces a ternary that told the author which of the two they had done:
 * `` `runAs:'user'` `` when `flow.runAs` was a string, `the default …` when it
 * was absent. That distinction is real, but the rule cannot observe it, and the
 * arm it picked depended on the SURFACE rather than on the metadata:
 *
 *  - **CLI (`os validate` / `os build` / `os lint`) — always the explicit arm.**
 *    `FlowSchema.runAs` carries `.default('user')`, and the registry wires this
 *    rule `input: 'parsed'`, so `flow.runAs` is the string `'user'` either way.
 *    `os lint` does not parse and would have escaped that, except that
 *    `defineStack` (and `defineFlow`) parse at *definition* time, so the config
 *    module hands even the non-parsing command a stack with the default already
 *    materialized. Measured on `examples/app-todo` with the `runAs` line deleted:
 *    both commands printed the EXPLICIT arm at an author who had declared nothing.
 *  - **Runtime publish gate (#4463) — both arms.** It judges `request.item`, the
 *    verbatim authored body (`saveMetaItem` keeps it verbatim past the schema
 *    check), so an omitted key really is absent there.
 *
 * So the same flow was told two different things by two shipped surfaces, and on
 * the surface an author uses first it was told the one that reads as an
 * accusation: *"you declared `runAs:'user'`"* to someone who declared nothing —
 * inviting "the tool is confused" at the exact moment the tool is right and the
 * fix is one line. Restoring the distinction would mean giving a `parsed`-tier
 * rule a second, pre-parse input; #5693 chose the wording instead.
 *
 * The parenthetical is a statement about the VALUE, not an accusation about the
 * author, so it stays true for someone who did write `runAs:'user'`. That is the
 * house pattern, not a new one: `flow-draft-status-ambiguous` says `has status
 * 'draft' (the default when none is authored)` for exactly this reason, on
 * exactly this mechanism (`validate-flow-trigger-readiness.ts`).
 *
 * `'user'` is spelled out rather than interpolated from `flow.runAs` because the
 * branch that uses this has already excluded `'system'` and the enum holds only
 * those two — so on every surface that reaches the message (CLI: parsed; runtime
 * gate: `safeParse`d against the overlay schema before the gate runs) the
 * effective identity IS `'user'`. Interpolating would re-introduce a limb only
 * an off-spec literal could reach, which is the defect this replaced.
 */
const RUNAS_EFFECTIVE_IDENTITY = "`runAs:'user'` (the default when none is declared)";

/**
 * The first data node ANYWHERE in a flow, with the region it was found in —
 * {@link FLOW_RUNAS_UNSCOPED}'s evidence that the flow performs a data operation
 * at all (#5633).
 *
 * Three properties of this search are load-bearing:
 *
 *  - **It returns the FIRST hit, not all of them.** The rule's verdict is about
 *    `flow.runAs`, a single declaration, so the finding is one per flow and the
 *    node is only cited to point the author at it. Collecting every data node
 *    would invite a per-node push and turn one wrong declaration into N
 *    identical build errors.
 *  - **Top-level first.** {@link collectFlowGraphs} yields the flow's own graph
 *    before it descends, so a flow with data nodes at both altitudes still cites
 *    the same node it cited before this widening — the top-level behaviour is
 *    bit-for-bit unchanged, including which node appears in the message.
 *  - **No region strip is needed.** A container's `config` physically contains
 *    its descendants', which is what forces {@link stripRegions} on the
 *    recursive config scans — but this search reads `node.type` only, and no
 *    container type (`loop`/`parallel`/`try_catch`) is a data node type. A nested
 *    write is therefore seen exactly once, in the region graph that owns it,
 *    never a second time through its enclosing container.
 */
function findDataNodeAnywhere(
  nodes: AnyRec[],
  edges: AnyRec[],
): { readonly node: AnyRec; readonly scope: string } | null {
  // A cast, not a parse — same contract as the main per-graph walk below: the
  // walk touches only `type` / `config`, and the arrays handed in are the ones
  // the caller already coerced through `recordsOf`, so a malformed member
  // cannot make this throw (this module never throws).
  for (const graph of collectFlowGraphs({
    nodes: nodes as unknown as FlowNodeParsed[],
    edges: edges as unknown as FlowEdgeParsed[],
  })) {
    // `recordsOf`, not `as unknown as AnyRec[]` (#16751). The top-level list is
    // clean by the caller's coercion, but a NESTED region's node list is only
    // `Array.isArray`-checked by `collectFlowGraphs` before it becomes a graph
    // — it carries the producer's word about its members, not a check. Same
    // decision made once more where that guarantee stops, through the one home.
    for (const node of recordsOf(graph.nodes)) {
      if (DATA_NODE_TYPES.has(typeof node.type === 'string' ? (node.type as string) : '')) {
        return { node, scope: graph.scope };
      }
    }
  }
  return null;
}

/**
 * #5482 — the two node types that carry the `multi` bulk declaration, with the
 * words their diagnostic uses for what an unbounded one does.
 *
 * `create_record` has no `filter` and no `multi`; `get_record` has a `filter`
 * but no `multi` and does not write. So this is the whole set, and it is spelled
 * out rather than derived from {@link DATA_NODE_TYPES} because membership means
 * "this executor forwards `config.multi` to the engine as bulk intent", which is
 * a claim about the executor, not about being a data node.
 */
const BULK_WRITE_CONSEQUENCE: ReadonlyMap<
  string,
  { readonly verb: string; readonly engineCall: string; readonly dispatchNote: string }
> = new Map([
  ['delete_record', {
    verb: 'deleted',
    engineCall: 'driver.deleteMany',
    // The delete dispatch is the one that is EXTRACTED and case-set-pinned
    // (`engine-delete-dispatch.ts`), so it can be cited by name.
    dispatchNote: "the engine's delete-dispatch case-set lists `multi with no predicate at all` as a legal `multi` call",
  }],
  ['update_record', {
    verb: 'overwritten',
    engineCall: 'driver.updateMany',
    // Update has no extracted dispatch module, so the branch itself is the
    // authority — and its refusal fires only WITHOUT the declaration.
    dispatchNote: "the engine takes its bulk branch on `options.multi` alone (`Update requires an ID or options.multi=true` is refused only when the declaration is absent)",
  }],
]);

/**
 * #3863 — an edge LABELLED like an error path but not TYPED as one.
 *
 * Error routing is `type: 'fault'`. `label` is cosmetic on an ordinary edge, so
 * `{ source, target, label: 'error' }` without the type does not mean "go here
 * on failure" — it is an unconditional out-edge, and `traverseNext` runs every
 * unconditional out-edge in parallel. The handler therefore fires on every
 * SUCCESSFUL run of the source node, concurrently with the real success path,
 * and never on a failure.
 *
 * Silent in both directions: the author believes errors are handled (they are
 * not — the run still aborts) and never notices the handler running when
 * nothing went wrong. The reading is especially natural for an AI author, since
 * `label: 'error'` is exactly what the intent sounds like.
 *
 * Deliberately narrow, because a label IS meaningful on a branching node: a
 * `decision`/`approval` executor returns a `branchLabel` and traversal then
 * prefers the edge with that label, so `label: 'error'` there is a real branch
 * selector. Conditional edges are likewise legitimate. Both are excluded.
 */
const ERROR_LABELS = new Set(['error', 'fault', 'failure', 'failed', 'catch', 'on_error', 'onerror', 'on error']);

/** Node types whose executor selects an out-edge BY LABEL (`branchLabel`). */
const BRANCH_LABEL_NODE_TYPES = new Set(['decision', 'approval', 'screen', 'try_catch']);

/**
 * Does this flow auto-launch on a SCHEDULE (so a run carries no trigger user)?
 * Accepts the three author-time signals: `flow.type === 'schedule'`, a start-node
 * `config.triggerType === 'schedule'`, or a start-node `config.schedule` descriptor.
 */
function isScheduleTriggered(flow: AnyRec, startCfg: AnyRec): boolean {
  if (flow.type === 'schedule') return true;
  if (typeof startCfg.triggerType === 'string' && startCfg.triggerType === 'schedule') return true;
  return startCfg.schedule != null;
}

/**
 * The trigger shapes that PROVABLY resolve no trigger user, with a human label
 * for the diagnostic (ADR-0073 D5, #3760). `null` when the flow's trigger either
 * supplies a user (`screen`) or may or may not, depending on who made the
 * triggering write (`record_change`, `autolaunched`) — those are not decidable
 * here and are caught at run time instead.
 *
 * Each entry is grounded in the trigger's own dispatch code, all of which build
 * an `AutomationContext` with no `userId` field at all:
 *   - schedule       — `trigger-schedule/src/schedule-trigger.ts`
 *   - time_relative  — `trigger-schedule/src/time-relative-trigger.ts`
 *   - api            — `trigger-api/src/api-trigger.ts` (webhook / queue)
 */
function userLessTriggerKind(flow: AnyRec, startCfg: AnyRec): string | null {
  if (isScheduleTriggered(flow, startCfg)) return 'schedule';
  if (startCfg.timeRelative != null) return 'time-relative';
  if (typeof startCfg.triggerType === 'string' && startCfg.triggerType === 'time_relative') return 'time-relative';
  if (flow.type === 'api') return 'api';
  if (typeof startCfg.triggerType === 'string' && startCfg.triggerType === 'api') return 'api';
  return null;
}

/**
 * Node-config keys that name a capability the automation engine does NOT have.
 * There is no aggregate node, so a `script`/`loop`/… node carrying these keys is
 * silently ignored — the node runs and computes nothing (templates #1870,
 * `publication_rollup`). Aggregation belongs in the data layer, not a flow.
 */
const PHANTOM_AGG_KEYS = new Set(['aggregations', 'aggregate', 'groupBy', 'rollup', 'having']);

/** If `v` is a CEL expression whose source calls a time function, return that source. */
function celTimeSource(v: unknown): string | null {
  if (v && typeof v === 'object' && (v as AnyRec).dialect === 'cel') {
    const src = (v as AnyRec).source;
    if (typeof src === 'string' && TIME_FN_RE.test(src)) return src;
  }
  return null;
}

/** Range operators — the building block of the CORRECT time-window pattern, never flagged. */
const RANGE_OPS = new Set(['$gte', '$gt', '$lte', '$lt', '$ne']);

/**
 * Walk a get_record/query `filter` for the date-EQUALITY footgun: a field bound
 * directly (`field: daysFromNow(N)`) or via `$eq` / `$in` to a time-function value.
 * A `Field.date` is stored with a time component, so two independently-computed
 * timestamps never compare equal — the query silently returns nothing (#1928 /
 * templates #1874). Range operators (`$gte`/`$lt` day windows) are the correct
 * shape and are never flagged.
 */
function scanFilterForDateEquality(
  filter: unknown,
  where: string,
  findings: FlowLintFinding[],
): void {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) return;
  for (const [key, val] of Object.entries(filter as AnyRec)) {
    if (key === '$or' || key === '$and') {
      if (Array.isArray(val)) for (const sub of val) scanFilterForDateEquality(sub, where, findings);
      continue;
    }
    // `key` is a field name; `val` is its constraint.
    const direct = celTimeSource(val); // `field: daysFromNow(N)` → implicit equality
    let hit: { op: string; src: string } | null = direct ? { op: '==', src: direct } : null;
    if (!hit && val && typeof val === 'object' && (val as AnyRec).dialect !== 'cel') {
      for (const [op, operand] of Object.entries(val as AnyRec)) {
        if (RANGE_OPS.has(op)) continue; // correct pattern — leave it
        if (op === '$eq') {
          const s = celTimeSource(operand);
          if (s) { hit = { op: '$eq', src: s }; break; }
        } else if (op === '$in' && Array.isArray(operand)) {
          for (const item of operand) {
            const s = celTimeSource(item);
            if (s) { hit = { op: '$in', src: s }; break; }
          }
          if (hit) break;
        }
      }
    }
    if (hit) {
      findings.push({
        where,
        message:
          `filter matches \`${key}\` by ${hit.op} against a time value (\`${hit.src}\`) — a date field carries a ` +
          `time component, so exact equality against \`${hit.src}\` (re-computed each run) silently matches nothing.`,
        // [#22161] One remedy line. Why the windows tile, and the declared
        // `timeRelative` sweep a T-minus rule can use instead, are
        // `os explain flow-date-equality-filter`.
        hint:
          `Use a one-day window instead: \`${key}: { $gte: daysFromNow(N), $lt: daysFromNow(N+1) }\` ` +
          `(wrap multiple tiers in \`$or\`).`,
        rule: FLOW_DATE_EQUALITY_FILTER,
      });
    }
  }
}

// Three kinds of flow node config string, each with its own reading:
//   - the VALUE slots (`create_record` / `update_record` `fields.*`,
//     `assignment` values, a notify node's `recipients` and its other computed
//     values, an http node's `body` — #19939): a CEL value envelope computes
//     the value, and a string is the literal text it spells; a `{…}` token
//     there is refused at `error` by the build door (`validate-expressions`,
//     the spec's one judge);
//   - the TEXT slots (#22110, ADR-0032 D3: a notify `title` / `message` /
//     `actionUrl` / `dedupKey`, an http `url` and each `headers` value, a screen `title` /
//     `description`, an `end` `message` — `FLOW_NODE_TEXT_SLOTS`): they render
//     the `{{ }}` holes of the formula template dialect;
//   - every other config string (a plugin node's own config, a
//     `connector_action` input, …): read as written — no flow template dialect
//     resolves there (#19939 S7 deleted the single-brace interpolator).
//     A node's declared literals (#19939: a notify node's `sourceObject`,
//     `actorId` and `payload`; an http node's `method`, `durable`, `timeoutMs`
//     and `signingSecret`, {@link LITERAL_KEYS}) are the same reading, named
//     key by key, and the contract refuses a token there.
// Two wrong-syntax mistakes AI/human authors carry over between them, or from
// other platforms:
//   - `{{ai_reply}}`  — double-brace outside a text slot. NOT flagged on a
//                       text slot, where it is the spelling; the reverse
//                       mistake there — a single-brace token on a text slot —
//                       is refused at `error` by the build door
//                       (`validate-expressions`, the spec's one judge), so this
//                       rule does not repeat it.
//   - `$source.id`    — a `$`-prefixed reference written bare (resolves as a
//                       literal string). Its hint names what the judge of the
//                       slot it sits in accepts: the CEL envelope in a value
//                       slot, the `{{ }}` hole in a text slot, and elsewhere
//                       that the value is read as written.
const DOUBLE_BRACE = /\{\{\s*[\w$][\w$.\s]*\}\}/;
// A `$Ident.field` not immediately inside a `{` (so `{$User.Id}` is NOT flagged).
// Require a letter/_ after `$` so currency like `$5.00` is never matched.
const BARE_DOLLAR_REF = /(?:^|[^{])\$[A-Za-z_]\w*\.[A-Za-z_]/;
// Every such reference, whole (`$error.message`), at the same anchor — what a
// text slot's or a value slot's hint names, one remedy per reference.
const BARE_DOLLAR_REFS = /(?:^|[^{])(\$[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)/g;

/** The distinct bare `$name.path` references in `text`, in order. */
function bareDollarRefsOf(text: string): string[] {
  return [...new Set([...text.matchAll(BARE_DOLLAR_REFS)].map((m) => m[1]!))];
}

/**
 * Whether `ref` is a run-user reference (`$User.Id`, `$User.<path>`) — the
 * retired dialect's `$User.` shortcut, whose value-slot remedy is the CEL
 * scope's `current_user` (the spec's value-slot judge names it). The lint's
 * mirror of that dialect's grammar went with its interpolator (#19939 S7);
 * this is the one arm of it the hint below reads.
 */
function isRunUserRef(ref: string): boolean {
  return ref.startsWith('$User.');
}

/**
 * Whether the flow engine binds the `$` root of `ref` (`$error`, `$record`, …).
 * Asked of the spec's text-slot judge, which admits a `{{ }}` hole over a `$`
 * root exactly when the engine binds it — the one place that answers which
 * `$` roots the engine binds (`flow-text-slot-template.ts`); a second list
 * here would drift from it.
 */
function engineBindsRootOf(ref: string): boolean {
  return textSlotTemplateRefusal(`{{ ${ref} }}`) === undefined;
}

/**
 * [#22477] The hint for bare `$name.path` references in a text slot's text
 * outside its holes. A reference whose hole the spec's text-slot judge admits
 * is prescribed that hole; one whose `$` root the flow engine does not bind
 * (`$User.Id`) would be refused as a hole too, so it gets the judge's own
 * refusal and remedy instead. The judge is ASKED, never re-listed here: which
 * `$` roots the engine binds is answered in one place
 * (`flow-text-slot-template.ts`), and a second list would drift from it.
 */
function textSlotBareDollarHint(outsideHoles: string): string {
  const holes: string[] = [];
  const unbound: string[] = [];
  for (const ref of bareDollarRefsOf(outsideHoles)) {
    if (textSlotTemplateRefusal(`{{ ${ref} }}`) === undefined) holes.push(`\`{{ ${ref} }}\``);
    else unbound.push(`\`${ref}\``);
  }
  // [#22161] One remedy line: the hole for each reference the judge admits,
  // and for the rest the remedy every refusal of an unbound `$` root ends
  // with. The judge's per-root remedy (the run user's `current_user.id`, the
  // flow's own variable written without the `$`, the user record a
  // `get_record` reads) is `os explain flow-bare-dollar-reference`.
  const parts = ['A text slot renders only `{{ }}` holes.'];
  if (holes.length > 0) parts.push(`Write it as a hole: ${holes.join(', ')}.`);
  if (unbound.length > 0) {
    parts.push(
      `${unbound.join(', ')} ${unbound.length === 1 ? 'has' : 'have'} no hole: compute the value into a variable ` +
        'with an `assignment` node and write `{{ v }}`.',
    );
  }
  return withinHintBudget(parts.join(' '), TEXT_SLOT_FALLBACK);
}

/**
 * Where a string sits in a value slot, for asking the spec's value-slot judge
 * about other text at the same position: the node type, the config, and the
 * key path to the string.
 */
interface ValueSlotPosition {
  readonly nodeType: string;
  readonly config: unknown;
  readonly path: readonly (string | number)[];
}

/**
 * [#19939] The CEL spelling the spec's value-slot judge gives `text` put at
 * `at` in place of the string there — its refusal without the rule sentence
 * every refusal leads with, which the hint states once. Asked AT the position,
 * never of the text standing alone: where an envelope is literal data (a string
 * inside an object or list literal, a legacy `assignment` shape) the judge
 * names the spelling that evaluates there, not an envelope at the position.
 */
function valueSlotSpellingAt(at: ValueSlotPosition, text: string): string {
  const probed = valueSlotRefusalAt(at.nodeType, at.config, at.path);
  const message = flowNodeValueTemplateRefusals(at.nodeType, withValueAt(at.config, at.path, text))
    .find((refusal) => refusal.path === probed?.path && refusal.source === text)?.message ?? '';
  return message.startsWith(VALUE_SLOT_TEMPLATE_REFUSAL)
    ? message.slice(VALUE_SLOT_TEMPLATE_REFUSAL.length).trimStart()
    : message;
}

/** [#22161] The bound every `fix:` line of the two wrong-syntax rules holds to. */
const HINT_BUDGET = 200;

/** `hint` when it is one line within {@link HINT_BUDGET}, otherwise `fallback`. */
function withinHintBudget(hint: string, fallback: string): string {
  return hint.length <= HINT_BUDGET ? hint : fallback;
}

/** A CEL value envelope as the spec's value-slot judge writes one in a remedy. */
const CEL_ENVELOPE = String.raw`\{ dialect: 'cel', source: (?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*") \}`;

/**
 * [#22161] The judge's remedy, when it opens by spelling the token directly:
 * `Write `{x}` as ENVELOPE` (a variable path, the run user's id, a date macro,
 * an expression, a filter operand, a collection), or `` `text` is text with
 * holes: write it as one CEL concatenation, ENVELOPE``. Every other opening
 * (a string inside an object or list literal, a legacy `assignment` shape, a
 * `$User` path that never resolved) means an envelope at the string's place
 * would not evaluate, so no one-line spelling is taken from it.
 */
const DIRECT_SPELLING = new RegExp(
  '^(?:Write (`[^`]+`) as|(`[^`]+`) is text with holes: write it as one CEL concatenation,) (' + CEL_ENVELOPE + ')',
);

/**
 * [#22161] `TOKEN as ENVELOPE`, the judge's own spelling of `text` at `at`
 * when its remedy opens with one ({@link DIRECT_SPELLING}), or `undefined`.
 * Read out of the judge's words, never re-spelled here.
 */
function directSpellingAt(at: ValueSlotPosition, text: string): string | undefined {
  const m = DIRECT_SPELLING.exec(valueSlotSpellingAt(at, text));
  return m ? `${m[1] ?? m[2]} as ${m[3]}` : undefined;
}

/** [#22161] A value slot's bare-`$` `fix:` line where no direct spelling fits in one line. */
const VALUE_SLOT_BARE_DOLLAR_FALLBACK =
  "A value slot stores a bare `$` reference as written: compute it in a CEL value envelope, `{ dialect: 'cel', "
  + "source: '…' }`, spelled as `os explain flow-bare-dollar-reference` says for this position.";

/**
 * [#22161] A value slot's double-brace `fix:` line where no direct spelling fits in one line. It points at
 * `os explain`, never at the build's own refusal: that refusal reads the string's outer braces as literal
 * text, so its spelling keeps them (`'{' + record.title + '}'`), not the hole the author meant.
 */
const VALUE_SLOT_DOUBLE_BRACE_FALLBACK =
  "A value slot reads no `{{ }}` template: compute the value in a CEL value envelope, `{ dialect: 'cel', "
  + "source: '…' }`, spelled as `os explain flow-double-brace-interpolation` says for this position.";

/** [#22161] A text slot's bare-`$` `fix:` line where the references do not fit in one line. */
const TEXT_SLOT_FALLBACK =
  'A text slot renders only `{{ }}` holes: write each reference as a hole over a variable the run binds '
  + '(`os explain flow-bare-dollar-reference`).';

/**
 * [#19939] The hint for bare `$name.path` references in a VALUE slot's string.
 * A value slot reads the CEL value envelope, so each reference is prescribed
 * the envelope the spec's value-slot judge writes for the `{…}` token the
 * reference names — asked of the judge, never re-spelled here, so the hint
 * and the build door's refusal cannot name two spellings. Which token a
 * reference names is read the way a text slot reads it
 * ({@link textSlotBareDollarHint}):
 *
 *  - the run user (`$User.Id`, `$User.<path>`) names `{$User.<path>}`, whose
 *    remedy is `current_user.id`, guarded for a flow that can run without a
 *    user — or, for any other path, the read of the user record;
 *  - a `$` root the engine binds ({@link engineBindsRootOf}) names that
 *    variable (`{$error.message}`);
 *  - any other `$` root names a variable the flow binds itself, which is
 *    written without the `$` (`$source.id` names `{source.id}`).
 */
function valueSlotBareDollarHint(text: string, at: ValueSlotPosition): string {
  const spellings: string[] = [];
  for (const ref of bareDollarRefsOf(text)) {
    const ownVariable = !isRunUserRef(ref) && !engineBindsRootOf(ref);
    const spelling = directSpellingAt(at, ownVariable ? `{${ref.slice(1)}}` : `{${ref}}`);
    if (spelling === undefined) return VALUE_SLOT_BARE_DOLLAR_FALLBACK;
    spellings.push(spelling);
  }
  // [#22161] One remedy line: the judge's own spelling of each reference.
  // What else the judge says at the position (a guard for a value that may
  // be absent, what a callee or the client is handed) is
  // `os explain flow-bare-dollar-reference`.
  return withinHintBudget(
    `A value slot stores a bare \`$\` reference as written: write ${spellings.join('; ')}.`,
    VALUE_SLOT_BARE_DOLLAR_FALLBACK,
  );
}

/** Every `{{ path }}` hole in a string — what {@link valueSlotDoubleBraceHint} reads as the author's intent. */
const DOUBLE_BRACE_HOLES = /\{\{\s*([\w$][\w$.\s]*?)\s*\}\}/g;

/**
 * [#19939] The hint for a `{{ }}` hole in a VALUE slot's string. A value slot
 * reads the CEL value envelope and no template: the spec's value-slot judge
 * refuses the string anyway, reading its outer braces as literal text (the
 * template wrote `{` and `}` around the value). The author meant holes, so the
 * hint names the envelope the judge writes for the string with each hole as
 * the single-brace token it means — asked of the judge at the string's own
 * position, never re-spelled, so the spelling evaluates where the string sits.
 */
function valueSlotDoubleBraceHint(text: string, at: ValueSlotPosition): string {
  const meant = text.replace(DOUBLE_BRACE_HOLES, (_hole, path: string) => `{${path}}`);
  const spelling = directSpellingAt(at, meant);
  // [#22161] One remedy line: the judge's own spelling of the holes it means.
  // That the value-slot refusal reads the outer braces as literal text, and
  // which slots read `{{ }}`, is `os explain flow-double-brace-interpolation`.
  return spelling === undefined
    ? VALUE_SLOT_DOUBLE_BRACE_FALLBACK
    : withinHintBudget(`A value slot reads no \`{{ }}\` template: write ${spelling}.`, VALUE_SLOT_DOUBLE_BRACE_FALLBACK);
}

/** Config keys whose string values are CEL predicates, not interpolated templates. */
const CEL_KEYS = new Set(['condition', 'expression', 'conditions']);

/**
 * [#19939] The keys an executor reads AS WRITTEN — literals, neither
 * interpolated nor evaluated: a `notify` node's `sourceObject`, `actorId` and
 * `payload` (`NotifyConfigSchema`, "notify literals") and an `http` node's
 * `method`, `durable`, `timeoutMs` and `signingSecret` (`HttpConfigSchema`,
 * "http slots and literals"). No flow computed one, so no value slot is built
 * there, and the contract refuses a `{…}` token or an envelope in one. Neither
 * brace dialect resolves there, so the two hints below name the value itself,
 * never a token the build would refuse. Kept in step with the contracts by
 * the pins in `lint-flow-patterns.test.ts` ("the notify literals", "the http
 * literals").
 */
const LITERAL_KEYS: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ['notify', new Set(['sourceObject', 'actorId', 'payload'])],
  ['http', new Set(['method', 'durable', 'timeoutMs', 'signingSecret'])],
]);

/**
 * [#19939 S7] The hint of either finding at a config string outside every value
 * slot, text slot and declared literal — a plugin node's own config, a
 * `connector_action` input, … No executor renders a template there, and the
 * single-brace interpolator is deleted, so nothing resolves a reference in
 * either dialect: the hint names the value itself — never a `{var}` token,
 * which nothing reads.
 */
const ELSEWHERE_HINT =
  'This flow node value is read as written: neither `{var}` nor `{{ }}` resolves here, and nothing evaluates a '
  + 'reference, braced or bare. Write the value itself.';
// [#22161] Which slots read `{{ }}` left the double-brace finding's line here;
// it is `os explain flow-double-brace-interpolation`.

/** The hint of either finding at a node's literal, by node type: nothing resolves a reference there. */
const LITERAL_HINTS: ReadonlyMap<string, string> = new Map([
  // [#22161] One remedy line each; that a brace token in one is refused at
  // `objectstack validate` and `registerFlow` (and in `signingSecret` by the
  // executor's parse) is each rule's `os explain` entry.
  [
    'notify',
    'A notify node\'s `sourceObject`, `actorId` and `payload` are literals: neither `{var}` nor `{{ }}` resolves '
      + 'there. Write the value itself.',
  ],
  [
    'http',
    'An http node\'s `method`, `durable`, `timeoutMs` and `signingSecret` are literals: neither `{var}` nor `{{ }}` '
      + 'resolves there. Write the value itself.',
  ],
]);

/**
 * The dotted position (`payload.meta.by`) of a string at a node's literal, with
 * the hint its findings take, or `undefined` elsewhere.
 */
function literalAt(nodeType: string, path: readonly (string | number)[]): { at: string; hint: string } | undefined {
  const keys = LITERAL_KEYS.get(nodeType);
  const hint = LITERAL_HINTS.get(nodeType);
  if (keys === undefined || hint === undefined || typeof path[0] !== 'string' || !keys.has(path[0])) return undefined;
  const at = path.map((segment, i) => (typeof segment === 'number' ? `[${segment}]` : `${i === 0 ? '' : '.'}${segment}`)).join('');
  return { at, hint };
}

/**
 * `config` without its node type's `{{ }}` text slots — the strings no template
 * renders. A slot whose text is only its MARKED values (`envelopeOnly`: a record
 * write's `fields`, ruling 6913660232) loses only those text envelopes; its
 * other values are value slots and stay, so a bare string there is still read
 * as the literal it is.
 */
function withoutTextSlots(nodeType: unknown, config: unknown): unknown {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return config;
  const slots = FLOW_NODE_TEXT_SLOTS.filter((slot) => slot.nodeType === nodeType);
  if (slots.length === 0) return config;
  const rest: AnyRec = { ...(config as AnyRec) };
  for (const slot of slots) {
    if (!slot.envelopeOnly) {
      delete rest[slot.key];
      continue;
    }
    const map = rest[slot.key];
    if (map && typeof map === 'object' && !Array.isArray(map)) {
      rest[slot.key] = Object.fromEntries(Object.entries(map as AnyRec).filter(([, v]) => !isFlowTextEnvelopeShaped(v)));
    }
  }
  return rest;
}

/** One string leaf of a node config, with the key path that reaches it. */
interface ConfigString {
  readonly value: string;
  readonly path: readonly (string | number)[];
}

/** Collect every interpolated-template string value in a node config (skips CEL keys). */
function collectTemplateStrings(
  value: unknown,
  key: string | undefined,
  out: ConfigString[],
  path: readonly (string | number)[] = [],
): void {
  if (key && CEL_KEYS.has(key)) return;
  if (typeof value === 'string') { out.push({ value, path }); return; }
  if (Array.isArray(value)) { value.forEach((v, i) => collectTemplateStrings(v, key, out, [...path, i])); return; }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as AnyRec)) collectTemplateStrings(v, k, out, [...path, k]);
  }
}

/** `node` with `value` at `path` — a copy along the path only, so the author's config is never written. */
function withValueAt(node: unknown, path: readonly (string | number)[], value: unknown): unknown {
  if (path.length === 0) return value;
  const [head, ...rest] = path;
  if (Array.isArray(node)) {
    const copy = [...node];
    copy[head as number] = withValueAt(node[head as number], rest, value);
    return copy;
  }
  const rec = (node ?? {}) as AnyRec;
  return { ...rec, [head as string]: withValueAt(rec[head as string], rest, value) };
}

/** A path token no author writes — what {@link valueSlotRefusalAt} puts at a position to ask the judge about it. */
const VALUE_SLOT_PROBE = '{os_lint_value_slot_probe}';

/**
 * [#19939] The judge's refusal of a probe token put at `path` — its `label`
 * names the VALUE slot the string at `path` sits in (`create_record field
 * value`, `assignment value`) and its `path` locates it the way the judge
 * does — or `undefined` when it sits in none. Asked of the spec's value-slot
 * judge, never re-listed: the positions are the ledger's `value` slots plus
 * the two legacy `assignment` shapes its executor still reads, normalised the
 * way the executor normalises them, and the judge refuses a path token put at
 * `path` exactly when it judges that position.
 */
function valueSlotRefusalAt(
  nodeType: string,
  config: unknown,
  path: readonly (string | number)[],
): { readonly label: string; readonly path: string } | undefined {
  const probed = withValueAt(config, path, VALUE_SLOT_PROBE);
  return flowNodeValueTemplateRefusals(nodeType, probed).find((refusal) => refusal.source === VALUE_SLOT_PROBE);
}

/** Edge `label`, normalized (trimmed, lowercased) for branch matching. */
function edgeLabelOf(e: AnyRec): string {
  return typeof e.label === 'string' ? e.label.trim().toLowerCase() : '';
}

/**
 * ADR-0044 send-back-for-revision footguns on an approval node that declares a
 * `revise` out-edge — the shapes an AI authoring an approval flow gets wrong:
 *  - the revise branch never loops back to the approval (the submitter reworks
 *    the record with nowhere to resubmit). This is a VALID DAG, so `registerFlow`
 *    ACCEPTS it — the linter is the only place that catches the dead end.
 *  - the loop DOES return to the approval, but the closing edge isn't declared
 *    `type: 'back'`, so `registerFlow` rejects it as an un-declared cycle. The
 *    lint fires at compile time with the specific fix (mark the resubmit edge).
 *  - the revise edge targets a plain `wait` — the shape ADR-0044 D3 originally
 *    prescribed, reversed by its 2026-07-28 amendment (#3823). An AI author
 *    following the old text generates it verbatim, which is exactly why this one
 *    is an `error` rather than a warning: nothing in the metadata itself said the
 *    node sat in a privileged position.
 */
/**
 * #3863 — flag edges labelled like an error path but left at the default type.
 * See {@link ERROR_LABELS} for why this is a footgun and what is excluded.
 */
function scanErrorLabelledEdges(
  at: string,
  nodes: AnyRec[],
  edges: AnyRec[],
  findings: FlowLintFinding[],
): void {
  const typeById = new Map<string, string>();
  for (const n of nodes) {
    if (typeof n.id === 'string') typeById.set(n.id, typeof n.type === 'string' ? n.type : '');
  }

  for (const e of edges) {
    const label = typeof e.label === 'string' ? e.label.trim().toLowerCase() : '';
    if (!ERROR_LABELS.has(label)) continue;
    if (e.type === 'fault') continue; // already an error path — nothing to say
    if (e.condition) continue; // a guarded edge is not the unconditional footgun
    const src = typeof e.source === 'string' ? e.source : '';
    // A branching node picks its out-edge BY label, so the label is load-bearing.
    if (BRANCH_LABEL_NODE_TYPES.has(typeById.get(src) ?? '')) continue;

    findings.push({
      where: `${at} · edge '${src}' → '${String(e.target)}'`,
      message:
        `edge is labelled '${String(e.label)}' but its type is '${String(e.type ?? 'default')}', not 'fault' — ` +
        `so it is an ORDINARY out-edge. Unconditional out-edges all run in parallel, so '${String(e.target)}' ` +
        `executes on every SUCCESSFUL run of '${src}' and never on a failure. The error path the label ` +
        `describes does not exist, and the run still aborts when '${src}' fails.`,
      // [#22161] One remedy line. Which failures a `fault` edge routes (a guard
      // refusal never does) is `os explain flow-error-label-not-fault`.
      hint: `Add \`type: 'fault'\` to this edge: only a \`fault\` edge runs when its source fails.`,
      rule: FLOW_ERROR_LABEL_NOT_FAULT,
    });
  }
}

/**
 * #4414 — a decision node that DECLARES a branch it cannot route.
 *
 * A decision has three declared ways to pick a branch, and until #4414 only one
 * of them worked. They now compose (`branchLabel` narrows the edge set →
 * `condition` gates → `isDefault` catches the rest), but composing them still
 * leaves four authorable shapes where what the author wrote does not route what
 * they meant. All four are silent at run time — the flow completes green, having
 * taken the wrong path — so they are caught here, at authoring time:
 *
 *  (1) `flow-branch-label-unmatched` — the decision's `conditions[].label` names
 *      a branch no out-edge carries. Traversal cannot honour a label nothing
 *      claims, so it falls back to considering EVERY out-edge. This is the
 *      shipped defect: app-crm's convert-lead guard computed `'No — proceed'`
 *      against out-edges labelled `'Yes'` / `'No'`, matched nothing, and ran
 *      both branches.
 *  (2) `flow-decision-unconditional-branch` — an out-edge nothing can gate: no
 *      `condition`, no `isDefault`, and no label the decision can select. It is
 *      traversed on EVERY pass, AFTER whichever guarded branch did match has
 *      run (the engine awaits the conditioned out-edges in declaration order,
 *      then an `isDefault` one when none held, and only then takes the
 *      unconditional out-edges, those together), so the guard next to it does
 *      not guard. The one pass it is not traversed on is the one where the
 *      guarded branch parks the run: the pause unwinds the traversal before
 *      the unconditional out-edges are reached and the resume does not come
 *      back to this node, a shape the flow schema refuses. #16093 gave the same id a second
 *      message for the strictly worse shape it could not previously see: NO
 *      out-edge gated and no `conditions[]` declared either. The rule was framed
 *      as "an unconditional edge undercuts a guarded one", so zero guarded edges
 *      read as nothing to undercut and the node was skipped — but a decision
 *      with no guard anywhere does not have less wrong with it, it selects no
 *      branch at all: every successor runs on every pass and the gateway is
 *      decoration. It is also the harder shape to notice in review, because the
 *      node still says `type: 'decision'`. A decision routing by
 *      `config.conditions[]` labels alone has declared its branching on the node
 *      and is not this shape; (1) already owns it when a declared label goes
 *      unclaimed.
 *  (3) `flow-default-edge-with-condition` — `isDefault` means "when nothing else
 *      matched"; a condition on the same edge contradicts it (BPMN forbids a
 *      conditional default flow). The condition wins and the marker is inert.
 *  (4) `flow-multiple-default-edges` — two fallbacks out of one node. Both are
 *      traversed when nothing matched, one after the other in declaration
 *      order (the engine awaits each default edge before the next), which is
 *      a fan-out, not the exclusive "otherwise" the marker promises.
 *  (5) `flow-inert-node-condition` — `config.condition` on a node that never
 *      reads it. The key is the trigger gate on `start` and dead on every other
 *      builtin, so the predicate reads like a guard and gates nothing.
 *  (6) `flow-decision-mode-invalid` (#15429) — a `config.mode` the spec's
 *      `DecisionConfigSchema` refuses: a value outside the closed pair, or a
 *      legal `mode` beside a non-empty `conditions` list, which is first-match
 *      on its own so the key would be accepted and never read (ruling A on
 *      #20168). The finding IS the schema's issue message, and `registerFlow`
 *      refuses the same shape with the same sentence.
 *  (7) `flow-decision-inclusive-overlap` (#15429, ruling item 4) — a decision
 *      declaring `mode: 'inclusive'` with two or more conditioned out-edges.
 *      An edge-branched decision is exclusive by default (the first true edge
 *      in declaration order wins); `inclusive` takes every one that holds, and
 *      where the conditions overlap that is more than one branch for one
 *      record. Beside (2), not a repeat of it: (2) is about an out-edge nothing
 *      gates, this is about gates that can all open.
 *
 * (6) GATES — the engine refuses the flow at registration with the same
 * sentence, so a warning would just be a slower way of finding out. (7) stays
 * advisory: it names what the declaration does, and the declaration is legal.
 *
 * (1) and (3) GATE — neither has a reading under which the author's metadata
 * routes what it says, on any run, so a warning would just be a slower way of
 * finding out. (2) and (4) stay advisory: an unconditional sibling is a legal
 * "maybe notify, always continue" fan-out, an all-unconditional decision is that
 * same fan-out written on the wrong node type — the successors it names do run,
 * every one of them, every pass — and two defaults can mean "when nothing
 * matched, do both". See the severity policy at the top of this file.
 *
 * The engine also warns when it hits (1) live — a stored flow authored before
 * this rule existed still reaches run time.
 */
function scanBranchRouting(
  at: string,
  nodes: AnyRec[],
  edges: AnyRec[],
  findings: FlowLintFinding[],
  sites?: FlowNodeSites,
): void {
  const outEdgesBySource = new Map<string, AnyRec[]>();
  for (const e of edges) {
    if (e.type === 'fault') continue; // error routing, not branch selection
    const src = typeof e.source === 'string' ? e.source : '';
    if (!src) continue;
    if (!outEdgesBySource.has(src)) outEdgesBySource.set(src, []);
    outEdgesBySource.get(src)!.push(e);
  }

  // (3) + (4) apply to every node's out-edges, not just decisions — `isDefault`
  //     is meaningful wherever conditional siblings exist.
  for (const [src, outs] of outEdgesBySource) {
    for (const e of outs) {
      if (e.isDefault === true && e.condition) {
        findings.push({
          where: `${at} · edge '${src}' → '${String(e.target)}'`,
          message:
            `edge sets \`isDefault: true\` AND a \`condition\` — contradictory. \`isDefault\` means ` +
            `"take this edge when NO sibling condition matched"; a condition makes it an ordinary ` +
            `guarded branch. The condition wins and the default marker routes nothing.`,
          hint:
            `Drop one: keep \`condition\` for a guarded branch, or drop it and keep \`isDefault: true\` ` +
            `for the "otherwise" path.`,
          rule: FLOW_DEFAULT_EDGE_WITH_CONDITION,
          // Gating: the two keys contradict, the condition always wins, and the
          // marker never routes. No reading makes it do what it says.
          severity: 'error',
        });
      }
    }
    const defaults = outs.filter((e) => e.isDefault === true && !e.condition);
    if (defaults.length > 1) {
      findings.push({
        where: `${at} · node '${src}'`,
        message:
          `${defaults.length} out-edges are marked \`isDefault: true\` (${defaults
            .map((e) => `'${String(e.target)}'`)
            .join(', ')}) — a node has at most ONE default path. All of them are traversed ` +
          `when no condition matches, one after another in declaration order, which is a fan-out, not an "otherwise".`,
        hint:
          `Keep \`isDefault: true\` on the single fallback edge and give the others a \`condition\` ` +
          `(or leave them unconditional if the fan-out really is intended).`,
        rule: FLOW_MULTIPLE_DEFAULT_EDGES,
      });
    }
  }

  // (5) #4414 — `config.condition` on a node that never reads it.
  //
  // The key is LIVE on `start`, where it is the trigger gate, and dead
  // everywhere else: the engine parse-validates it on every node at
  // registration (so a malformed one is caught), and then no executor but the
  // start path looks at it. On a `decision` the name makes it read as the
  // branch predicate — app-todo's `check_recurring` carried one for exactly
  // that reason, a third copy of a predicate its out-edges were already
  // enforcing. Where the out-edges are NOT already deciding, the same shape is
  // a guard that does nothing and every out-edge runs.
  //
  // Advisory: the surrounding edges usually still route correctly, so this is
  // dead weight rather than a provable misroute (the gating bar is at the top
  // of this file).
  for (const node of nodes) {
    const nodeType = typeof node.type === 'string' ? node.type : '';
    if (!INERT_CONDITION_NODE_TYPES.has(nodeType)) continue;
    const cfg = (node.config ?? {}) as AnyRec;
    if (cfg.condition == null || conditionSource(cfg.condition).trim() === '') continue;
    findings.push({
      where: `${at} · node '${String(node.id)}' (${nodeType})`,
      message:
        `\`config.condition\` is set but nothing reads it — the key is the trigger gate on a \`start\` ` +
        `node and is ignored on every other node type, so this predicate never gates anything. ` +
        `(It is still parse-validated at registration, which is why a malformed one is caught and an ` +
        `inert one is not.)`,
      hint:
        nodeType === 'decision'
          ? `Branching lives on the OUT-EDGES: give each branch its own \`condition\` and mark the ` +
            `fallback \`isDefault: true\`. If the edges already carry the predicate, delete this copy.`
          : `Delete it, or move the predicate to the incoming edge's \`condition\` if this step was ` +
            `meant to be conditional.`,
      rule: FLOW_INERT_NODE_CONDITION,
    });
  }

  // (1) + (2) are about a DECISION's own declared branching.
  for (const node of nodes) {
    if (node.type !== 'decision') continue;
    const nid = typeof node.id === 'string' ? node.id : '';
    if (!nid) continue;
    const outs = outEdgesBySource.get(nid) ?? [];
    if (outs.length === 0) continue;
    // The user sentence's names and the node's path (#34818): the builder
    // reads the decision and its successors by their labels.
    const site = sites?.nodes.get(node);
    const labelOfId = (id: unknown): string => {
      const target = nodes.find((n) => n.id === id);
      return target ? (sites?.nodes.get(target)?.label ?? flowNodeLabel(target, 0)) : String(id);
    };
    const userSite = (shape: 'none' | 'mixed', targets: readonly AnyRec[]) => ({
      ...(site ? { path: site.path } : {}),
      ...(sites
        ? {
            userTextParams: {
              flow: sites.flowLabel,
              node: site?.label ?? nid,
              shape,
              // One label per line: each locale's sentence quotes and joins them.
              targets: targets.map((e) => labelOfId(e.target)).join('\n'),
            },
          }
        : {}),
    });

    const cfg = (node.config ?? {}) as AnyRec;
    const declaredLabels = new Set(
      (Array.isArray(cfg.conditions) ? (cfg.conditions as AnyRec[]) : [])
        .map((c) => (typeof c?.label === 'string' ? c.label.trim().toLowerCase() : ''))
        .filter(Boolean),
    );
    const edgeLabels = new Set(outs.map(edgeLabelOf).filter(Boolean));

    // (6) #15429 — the decision's `mode`, judged by the spec's own contract.
    //     Only issues rooted at `mode` are reported here: the same parse also
    //     refuses an undeclared key, but that strictness binds at authoring by
    //     the standing decision in `schemaless-node-config.zod.ts`, and (5)
    //     above already owns the one such key an author reaches for. Read
    //     before (1)/(2): a decision whose `mode` is refused never registers,
    //     so what its branches would route is moot until the key is fixed —
    //     but the other findings still print, so the author fixes it once.
    const modeVerdict = DecisionConfigSchema.safeParse(cfg);
    if (!modeVerdict.success) {
      for (const issue of modeVerdict.error.issues) {
        if (issue.path[0] !== 'mode') continue;
        findings.push({
          where: `${at} · decision '${nid}' · config.mode`,
          message: issue.message,
          // [#22161] One remedy line. That `registerFlow` refuses the same
          // sentence is `os explain flow-decision-mode-invalid`.
          hint:
            `Omit \`mode\` (the first true out-edge wins) or set \`mode: 'inclusive'\` (every true ` +
            `out-edge runs); a \`conditions\` list takes no \`mode\`.`,
          rule: FLOW_DECISION_MODE_INVALID,
          // Gating: the engine refuses the same declaration at registration.
          severity: 'error',
        });
      }
    }

    // (7) #15429 ruling item 4 — an inclusive gateway whose gates can all
    //     open. Counted over conditioned out-edges only (a `fault` edge is error
    //     routing and was dropped above; an `isDefault` edge opens only when
    //     nothing else did), so one conditioned edge plus a default is not
    //     this shape: there, inclusive and exclusive cannot differ.
    if (cfg.mode === 'inclusive') {
      const conditioned = outs.filter((e) => e.condition && conditionSource(e.condition).trim() !== '');
      if (conditioned.length >= 2) {
        findings.push({
          where: `${at} · decision '${nid}'`,
          message:
            `declares \`mode: 'inclusive'\` with ${conditioned.length} conditioned out-edge(s) ` +
            `(${conditioned.map((e) => `'${String(e.target)}'`).join(', ')}) — EVERY one whose condition ` +
            `holds runs, one after another, so where the conditions overlap more than one branch runs ` +
            `for one record. Nothing checks that they partition.`,
          // [#22161] One remedy line. When to keep `inclusive`, and where
          // `os migrate meta --from 17` left the key, are
          // `os explain flow-decision-inclusive-overlap`.
          hint:
            `If exactly one branch was meant, delete \`mode\`: the first out-edge whose condition holds ` +
            `then wins, in declaration order (mark the fallback \`isDefault: true\`).`,
          rule: FLOW_DECISION_INCLUSIVE_OVERLAP,
        });
      }
    }

    // (1) a declared branch label nothing claims. `default` is the engine's own
    //     sentinel for "no declared condition matched" and is additionally
    //     claimed by the BPMN default edge, so it is never counted as unclaimed.
    const unclaimed = [...declaredLabels].filter((l) => !edgeLabels.has(l));
    if (unclaimed.length > 0) {
      findings.push({
        where: `${at} · decision '${nid}'`,
        message:
          `declares branch label(s) ${unclaimed.map((l) => `'${l}'`).join(', ')} that no out-edge ` +
          `carries — out-edge labels are [${[...edgeLabels].map((l) => `'${l}'`).join(', ') || 'none'}]. ` +
          `Traversal cannot honour a label nothing claims, so it falls back to considering EVERY ` +
          `out-edge and the branch the decision computed is ignored.`,
        // [#22161] One remedy line. How a label selects its out-edge, and the
        // one-mechanism rule, are `os explain flow-branch-label-unmatched`.
        hint:
          `Make an out-edge's \`label\` match the declared branch exactly, or drop \`config.conditions\` ` +
          `and branch on the edges instead.`,
        rule: FLOW_BRANCH_LABEL_UNMATCHED,
        // Gating: a label nothing claims cannot route under ANY reading, on
        // every run. See the severity policy at the top of this file.
        severity: 'error',
      });
    }

    // (2) an out-edge nothing can gate: no condition, not the default, and not
    //     selectable by a label the decision declares.
    const gated = outs.filter((e) => e.condition || e.isDefault === true);
    const declaresConditions = Array.isArray(cfg.conditions) && (cfg.conditions as unknown[]).length > 0;

    if (gated.length === 0) {
      // (2a) #16093 — the decision gates on NOTHING. The old framing read this
      //      as "no branching declared at all, nothing to undercut" and skipped
      //      it; that reads zero guarded edges as an absence when it is the
      //      defect. A decision routing by `config.conditions[]` labels alone
      //      is NOT inert — its branching is declared on the node — and (1)
      //      above already reports it when no out-edge claims a declared label,
      //      so it is excluded here rather than reported twice.
      if (!declaresConditions) {
        findings.push({
          where: `${at} · decision '${nid}'`,
          message:
            `gates on NOTHING — none of its out-edge(s) ` +
            `(${outs.map((e) => `'${String(e.target)}'`).join(', ')}) carries a \`condition\` or ` +
            `\`isDefault\`, and the decision declares no \`config.conditions[]\`. With no branch to ` +
            `select, EVERY out-edge is traversed on EVERY pass, in parallel — the node is typed ` +
            `\`decision\` but routes exactly as a non-decision step would, so the gateway is decoration.`,
          // [#22161] One remedy line. What to do when the fan-out is meant
          // is `os explain flow-decision-unconditional-branch`.
          hint:
            `Gate the branches: a \`condition\` per out-edge plus \`isDefault: true\` on the fallback, or a ` +
            `\`config.conditions[]\` whose \`label\` matches an out-edge's.`,
          rule: FLOW_DECISION_UNCONDITIONAL_BRANCH,
          ...userSite('none', outs),
        });
      }
      // Either way no out-edge is gated, so the mixed-branch check below — an
      // unconditional edge undercutting a guarded sibling — has no sibling to
      // read and would only report the same node a second time.
      continue;
    }
    const ungated = outs.filter(
      (e) => !e.condition && e.isDefault !== true && !declaredLabels.has(edgeLabelOf(e)),
    );
    if (ungated.length > 0) {
      findings.push({
        where: `${at} · decision '${nid}'`,
        message:
          `has guarded out-edge(s) alongside unconditional one(s) ` +
          `(${ungated.map((e) => `'${String(e.target)}'`).join(', ')}) — an unconditional out-edge is ` +
          `traversed on EVERY pass, after whichever guarded branch matched has run, so the ` +
          `decision does not actually exclude it. (Where that guarded branch parks the run — an ` +
          `approval, a screen, a wait — the unconditional out-edge is never taken at all, and the flow ` +
          `schema refuses the flow.) A \`label\` alone does not select a path unless the ` +
          `decision declares a matching \`conditions[].label\`.`,
        hint:
          `Mark the fallback \`isDefault: true\` so it is taken only when no sibling condition matched ` +
          `(BPMN default flow), or give it its own \`condition\`.`,
        rule: FLOW_DECISION_UNCONDITIONAL_BRANCH,
        ...userSite('mixed', ungated),
      });
    }
  }
}

/**
 * #5482 — is this AUTHORED `filter` provably carrying no condition at all, so
 * that the write it is supposed to bound is bounded by nothing?
 *
 * The question is "does this filter reduce to TRUE", and #5659 stopped it being
 * answered by hand. Three shapes answer `true`:
 *
 *  - the key is **absent** (`undefined` / `null`). The executor substitutes `{}`
 *    (`resolveNodeFilter(cfg.filter ?? {}, …)` in `crud-nodes.ts`).
 *  - a plain object with **zero own keys** (`{}`), which the executor passes
 *    through unchanged.
 *  - anything the shared identity reduction resolves to TRUE — `{ $and: [] }`
 *    (the AND identity: a conjunction of zero conditions constrains nothing) and
 *    `{ $or: [{}] }` (a TRUE disjunct absorbs its `$or`) are the two that occur
 *    in authored metadata, and both were INVISIBLE here until #5659.
 *
 * All of them arrive at the engine as an unbounded write:
 * `resolveEngineDeleteDispatch` classifies `where: {}` as `multi` (its case-set
 * lists `multi with no predicate at all` as legal) and every driver reads a
 * TRUE-reducing filter as every row.
 *
 * ## Why the third bullet is a CALL and not a third `if`
 *
 * This function used to end at the second bullet, and said so in a paragraph
 * that is now this change's own justification: the empty combinators were left
 * alone not because their answer was unclear — #5322/#5134 ruled it — but
 * because deciding which is which requires the identity REDUCTION, and that
 * reduction existed three times over (`reduceFilterNode` in driver-sql, in
 * driver-mongodb, and the matcher's algebra in driver-memory). "Hand-writing a
 * fourth copy inside a linter is how the scan and the validator come to answer
 * with two different predicates." #5659 removed the reason to choose: the
 * reduction is `@objectstack/spec`'s {@link reduceFilterVerdict} now, proven
 * against `FILTER_LOGIC_CASES`, and all four consumers read it.
 *
 * What the reduction does NOT warn about matters as much as what it does:
 * `{ $or: [] }` is FALSE (matches NOTHING — the opposite of a whole-object
 * write) and `{ $not: {} }` is FALSE likewise. A hand-written "is it an empty
 * combinator" test would have warned about both; the shared verdict cannot,
 * because it is the same verdict the drivers execute.
 *
 * Everything else is left alone, deliberately:
 *
 *  - **any node carrying a real predicate** (verdict `'clause'`) — including an
 *    operand envelope that will evaluate to nothing. That is the #3810 guard's
 *    fact, judged at run time against the evaluated operand, and this rule must
 *    not pre-empt it: at authoring time the condition IS written.
 *  - **a non-object `filter`** (string, array, number). `DeleteRecordConfigSchema`
 *    /`UpdateRecordConfigSchema` type it `z.record(z.string(), z.unknown())`, so
 *    the node is refused BY NAME at execute time (`parseNodeConfig`). Warning
 *    "the object is unbounded" about metadata the schema already rejects would
 *    describe a run that never happens. Kept as a guard HERE rather than left to
 *    the reduction: the shared predicate takes a node, and a linter that hands
 *    it a string would be asking a question the schema already answered.
 */
function filterCarriesNoCondition(filter: unknown): boolean {
  if (filter === undefined || filter === null) return true;
  if (typeof filter !== 'object' || Array.isArray(filter)) return false;
  // Hookless: this linter refuses nothing. A shape the reduction cannot resolve
  // answers `'clause'`, i.e. no warning — the conservative direction for a rule
  // whose message asserts "every row of this object is written".
  return reduceFilterVerdict(filter as AnyRec) === 'true';
}

/**
 * #5659 — name the shape the author actually wrote, for a message that has to be
 * right about "this is the whole object".
 *
 * The two combinator spellings get their own wording rather than being folded
 * into "an EMPTY `filter`": `{ $and: [] }` is not empty, it is a conjunction of
 * zero conditions, and an author told their non-empty filter is "empty" will
 * look for a typo instead of reading the identity. Only reached for a filter
 * {@link filterCarriesNoCondition} already resolved to TRUE.
 */
function describeUnboundedFilter(filter: unknown): string {
  if (filter === undefined || filter === null) return 'no `filter` key';
  if (Object.keys(filter as AnyRec).length === 0) return 'an EMPTY `filter`';
  return `a \`filter\` that REDUCES TO TRUE (\`${previewFilter(filter)}\`)`;
}

/** A short, non-throwing rendering of the offending filter for the message. */
function previewFilter(filter: unknown): string {
  try {
    const json = JSON.stringify(filter);
    if (typeof json !== 'string') return typeof filter;
    return json.length > 80 ? `${json.slice(0, 77)}...` : json;
  } catch {
    return typeof filter;
  }
}

/**
 * #5482 — a `delete_record` / `update_record` that DECLARES `multi: true` and
 * bounds it with nothing: the whole-object write.
 *
 * Reachable only since #5393 gave these nodes a bulk declaration at all. Before
 * it, the executor never passed `options.multi`, so the engine refused every
 * predicate write (`Delete requires an ID or options.multi=true`) and "empty
 * filter + bulk" was not an authoring surface. It is one now, and it is a
 * legitimate one: the engine's own dispatch case-set lists `multi with no
 * predicate at all` as a valid `multi` call, so an explicit whole-object purge
 * is expressible by design (`engine-delete-dispatch.ts`).
 *
 * Which is why this WARNS and does not gate, and why the fix for #5482 is not a
 * spec refine: forbidding the shape would delete an intent the platform grants
 * on purpose. What was missing is only that the author hears about it BEFORE the
 * rows go — until now the sole feedback was the step's `acted` count, reported
 * after the fact.
 *
 * ## Not a second copy of the #3810 guard
 *
 * `crud-nodes.ts` refuses a node at run time when a condition the author WROTE
 * evaluated to nothing (an operand envelope answering `null`, which would
 * leave `{}` or match every empty field), and it is
 * deliberately keyed on "a condition the author wrote is gone", not on "the
 * filter is empty": losing one of two conditions still widens the blast radius,
 * and an intentionally empty filter erases nothing, so `crud-filter-guard.test.ts`
 * pins that such a filter is still allowed.
 *
 * So the two judge different facts and neither subsumes the other:
 *
 * | fact                                  | judged by            | when      | verdict |
 * |---------------------------------------|----------------------|-----------|---------|
 * | a written condition vanished          | #3810 filter guard   | run time  | refuse  |
 * | no condition was ever written         | this rule            | authoring | warn    |
 *
 * A node with `filter: { owner: { dialect: 'cel', source: 'record.owner' } }` is
 * silent here (a condition IS written) and refused there when the record has
 * no owner. A node with no `filter` at all is warned about
 * here and — correctly — allowed there.
 */
function scanUnboundedBulkWrites(
  at: string,
  nodes: AnyRec[],
  findings: FlowLintFinding[],
): void {
  for (const node of nodes) {
    const nodeType = typeof node.type === 'string' ? node.type : '';
    const consequence = BULK_WRITE_CONSEQUENCE.get(nodeType);
    if (!consequence) continue;
    const cfg = (node.config ?? {}) as AnyRec;
    // `=== true` is the executor's own test (`multi: cfg.multi === true`), and
    // the schema types the key `z.boolean()` — a `multi: 'true'` is refused by
    // the parse, so treating it as declared bulk intent would warn about a node
    // that cannot run.
    if (cfg.multi !== true) continue;
    if (!filterCarriesNoCondition(cfg.filter)) continue;

    const objectName = typeof cfg.objectName === 'string' && cfg.objectName ? cfg.objectName : '(unnamed object)';
    const filterState = describeUnboundedFilter(cfg.filter);
    findings.push({
      where: `${at} · node '${String(node.id)}' (${nodeType})`,
      message:
        `declares \`multi: true\` with ${filterState} — this is a WHOLE-OBJECT write, by declaration: every ` +
        `row of '${objectName}' is ${consequence.verb} on every run. The executor forwards the filter as \`where\` ` +
        `(an absent key becomes \`{}\`) plus the bulk intent, ${consequence.dispatchNote}, and it lands on ` +
        `\`${consequence.engineCall}\` bounded by nothing — a filter that reduces to TRUE constrains no row. ` +
        `Nothing refuses it at run time, so the only feedback is the step's \`acted\` row count — reported ` +
        `AFTER the rows are gone.`,
      // [#22161] One remedy line. The worked example, keeping a whole-object
      // write that is meant, and how this differs from the run-time
      // erased-condition guard are `os explain flow-multi-write-unfiltered`.
      hint: `Write the constraint you mean into \`filter\`, e.g. \`{ status: 'closed' }\`.`,
      // Warning, not `error`: see the severity policy at the top of this file.
      // The shape has a legitimate reading the engine grants on purpose, so it is
      // not provably wrong — unlike the gating members of this family.
      rule: FLOW_MULTI_WRITE_UNFILTERED,
    });
  }
}

/**
 * Per object name, each field whose value moves a STORED computed field, with
 * the stored fields it moves (sorted). See {@link storedInputsByObject}.
 */
type StoredInputIndex = ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>;

/** The CEL source of a field's `expression` (shorthand string or envelope), or `undefined` for another dialect. */
function storedExpressionSource(raw: unknown): string | undefined {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const rec = raw as AnyRec;
    if (typeof rec.dialect === 'string' && rec.dialect !== 'cel') return undefined;
    if (typeof rec.source === 'string') return rec.source;
  }
  return undefined;
}

/**
 * Index the stack's objects, as the registry SERVES them (`objectsAsServed`:
 * an extension's field counts like a declared one), by the fields that are
 * inputs of a stored computed field.
 *
 * A stored computed field is the engine's own test (`planStoredExpressions`):
 * not a `formula`, and declares an `expression`. Its inputs are the
 * `record.<field>` names its source reads — `bareFields` plus the first hop of
 * each traversal, exactly `storedExpressionReads` in objectql — followed
 * through another stored field it reads (the engine computes the plan in
 * order, so moving that field's input moves this one too). A stored field
 * itself is never an input here: a caller value for it is replaced, not
 * stored, so setting it moves nothing.
 *
 * Silent by construction where the reader cannot name the reads — a source
 * in another dialect, or one that does not parse (the expression pass owns
 * that verdict): this is an advisory whose message asserts that the patch
 * moves an input, so it says nothing it cannot back.
 */
function storedInputsByObject(stack: AnyRec): StoredInputIndex {
  const index = new Map<string, Map<string, string[]>>();
  for (const obj of objectsAsServed(stack).objects) {
    const objectName = typeof obj.name === 'string' ? obj.name : '';
    if (!objectName) continue;
    const defs = new Map<string, AnyRec>();
    for (const f of recordsOf(obj.fields)) {
      if (typeof f.name === 'string' && f.name) defs.set(f.name, f);
    }
    const isStored = (def: AnyRec | undefined): boolean => !!def && def.type !== 'formula' && !!def.expression;
    const directReads = (name: string): readonly string[] => {
      const source = storedExpressionSource(defs.get(name)?.expression);
      if (source === undefined) return [];
      const analysis = analyzeRelationshipTraversals(source);
      return analysis ? [...analysis.bareFields, ...analysis.traversals.keys()] : [];
    };
    const byInput = new Map<string, string[]>();
    for (const [storedName, def] of defs) {
      if (!isStored(def)) continue;
      const inputs = new Set<string>();
      const seen = new Set<string>([storedName]);
      const queue = [...directReads(storedName)];
      while (queue.length > 0) {
        const read = queue.shift()!;
        if (isStored(defs.get(read))) {
          if (seen.has(read)) continue;
          seen.add(read);
          queue.push(...directReads(read));
          continue;
        }
        inputs.add(read);
      }
      for (const input of inputs) {
        const moved = byInput.get(input) ?? [];
        moved.push(storedName);
        byInput.set(input, moved);
      }
    }
    if (byInput.size === 0) continue;
    for (const moved of byInput.values()) moved.sort();
    index.set(objectName, byInput);
  }
  return index;
}

/**
 * Does a flow `filter` pin `id` to ONE value by equality, so the write matches
 * at most one row? Read as the filter grammar reads it
 * ({@link flowFilterOperands}): the top-level keys of a condition and the
 * members of an `$and` list are a conjunction, so an `id` pinned in any of
 * them bounds the whole match. Pinned means `id: V` or `id: { $eq: V, … }`
 * where `V` is a scalar literal or a CEL value envelope (one operand, which an
 * array cannot replace: an array in the equality slot is refused by the query).
 * Not pinned, so still judged: an `id` under `$or` or `$not`, `$in` / `$ne`, a
 * cross-field `{ $field }` comparand, a nested-relation object.
 */
function filterPinsId(filter: unknown, seen: Set<object> = new Set()): boolean {
  if (filter === null || typeof filter !== 'object' || Array.isArray(filter)) return false;
  if (seen.has(filter)) return false;
  seen.add(filter);
  const cond = filter as AnyRec;
  const oneValue = (v: unknown): boolean =>
    (v !== null && v !== undefined && typeof v !== 'object') || isExpressionEnvelopeShaped(v);
  const id = cond.id;
  if (oneValue(id)) return true;
  if (id !== null && typeof id === 'object' && !Array.isArray(id) && '$eq' in id && oneValue((id as AnyRec).$eq)) {
    return true;
  }
  return Array.isArray(cond.$and) && cond.$and.some((member: unknown) => filterPinsId(member, seen));
}

/**
 * An `update_record` that DECLARES `multi: true` and whose `fields` set an input
 * of a stored computed field on its target object.
 *
 * The engine keeps its refusal on purpose (ADR-0058 Addendum II D3: a predicate
 * write is one `updateMany`, never split into single-row writes; the
 * `expression` describe in `packages/spec/src/data/field.zod.ts`): one patch
 * reaches every matched row, so a computed value is stored only when it is the
 * same on every row, and a patch that computes different values on different
 * rows is refused (`VALIDATION_FAILED`) before anything is written. Which of the
 * two a run meets depends on the rows, so this cannot be proven at authoring
 * and WARNS (the severity policy at the top of this file): a patch that sets
 * every input of the expression to a literal computes one value and is stored.
 * What the author gets is the refusal named before the first run, with the
 * shape that always works — read the rows, loop, update each by id, where each
 * row is computed from its own stored row.
 *
 * Judged only against an object the stack carries; a target it does not carry
 * is not judged (the runtime publish door's snapshot carries `objects`, a CLI
 * stack its own). Independent of {@link FLOW_MULTI_WRITE_UNFILTERED}: an
 * unbounded `multi` update that moves an input is both, and gets both.
 */
function scanBulkUpdatesMovingStoredInputs(
  at: string,
  nodes: AnyRec[],
  storedInputs: StoredInputIndex,
  findings: FlowLintFinding[],
): void {
  if (storedInputs.size === 0) return;
  for (const node of nodes) {
    if (node.type !== 'update_record') continue;
    const cfg = (node.config ?? {}) as AnyRec;
    // The executor's own test, as in {@link scanUnboundedBulkWrites}.
    if (cfg.multi !== true) continue;
    const objectName = typeof cfg.objectName === 'string' ? cfg.objectName : '';
    const byInput = objectName ? storedInputs.get(objectName) : undefined;
    if (!byInput) continue;
    const fields = cfg.fields;
    if (!fields || typeof fields !== 'object' || Array.isArray(fields)) continue;
    const moving = Object.keys(fields).filter((key) => byInput.has(key)).sort();
    if (moving.length === 0) continue;
    // A filter pinning `id` by equality matches at most one row, so the
    // computed value cannot differ between rows: the compare-and-set form.
    if (filterPinsId(cfg.filter)) continue;
    const stored = [...new Set(moving.flatMap((key) => byInput.get(key) ?? []))].sort();
    const quote = (names: readonly string[]): string => names.map((n) => `\`${n}\``).join(', ');
    findings.push({
      where: `${at} · node '${String(node.id)}' (update_record)`,
      message:
        `declares \`multi: true\` and sets ${quote(moving)}, an input of the stored computed ` +
        `${stored.length === 1 ? 'field' : 'fields'} ${quote(stored)} on '${objectName}'. One predicate update ` +
        `writes one patch to every matched row, so the engine stores the computed value only when it is the ` +
        `same on every row; when it differs between rows the whole update is refused (\`VALIDATION_FAILED\`) ` +
        `and nothing is written.`,
      hint: 'Read the rows with `get_record` (same filter, `limit` above 1), `loop` over them, and `update_record` ' +
        'each with `filter: { id: item.id }` and no `multi`.',
      // Warning, not `error`: a patch whose computed value is the same on every
      // matched row is stored, so the shape is not provably refused.
      rule: FLOW_MULTI_UPDATE_MOVES_STORED_INPUT,
    });
  }
}

/**
 * An approval step has one out-edge labelled `approve` and one labelled `reject`
 * (`APPROVAL_BRANCH_LABELS`, `@objectstack/spec/automation`), and a decision goes
 * on along the edge that carries its label, matched exactly. Where the out-edges
 * are labelled `Approved` / `通过`, or claim one decision and not the other, the
 * decision without an edge is refused before anything is recorded and the
 * request stays pending (`branchesNotNaming`, the engine's rule and the
 * approvals service's). Where no out-edge carries a label there are no branches
 * to choose from, and an approval and a rejection both take every out-edge.
 *
 * A step with `onEmptyApprovers: 'auto_approve'` and no approver makes no
 * request: it completes naming the branch `approve`, and with no out-edge
 * labelled so `traverseNext` takes every out-edge, whatever their labels, the
 * rejecting one included.
 *
 * An approval with no out-edge at all ends the flow on either decision and is not
 * reported; a `fault` edge routes failures, not decisions, and is not counted.
 *
 * The revise window an approval sends a request back to is the same reading one
 * step on: a resubmit names `resubmit`, and a window whose out-edges carry labels
 * without that one (`Resubmit`, `重新提交`) refuses it, so a returned request
 * cannot be submitted again. A window whose out-edges carry no label at all takes
 * the resubmit and is not reported (`branchesNotNaming`, the engine's rule).
 */
function scanApprovalDecisionEdges(
  at: string,
  nodes: AnyRec[],
  edges: AnyRec[],
  findings: FlowLintFinding[],
  sites?: FlowNodeSites,
): void {
  for (const node of nodes) {
    if (node.type !== APPROVAL_NODE_TYPE || typeof node.id !== 'string') continue;
    const outs = edges.filter((e) => e.source === node.id && e.type !== 'fault');
    if (outs.length === 0) continue;
    const labels = new Set(outs.map((e) => (typeof e.label === 'string' ? e.label : '')));
    const missing = (['approve', 'reject'] as const).filter((d) => !labels.has(d));
    if (missing.length === 0) continue;
    const written = [...labels].map((l) => (l ? `'${l}'` : '(none)')).join(', ');
    findings.push({
      severity: 'error',
      where: `${at} · approval '${node.id}'`,
      ...(sites?.nodes.get(node) ? { path: sites.nodes.get(node)!.path } : {}),
      message:
        `approval '${node.id}' has no out-edge labelled ${missing.map((d) => `'${d}'`).join(' or ')} ` +
        `(its out-edge labels: ${written}). A decision goes on along the out-edge that carries its exact label: ` +
        'where the out-edges carry other labels it is refused, and where they carry none an approval and a ' +
        "rejection both take every out-edge. A step with `onEmptyApprovers: 'auto_approve'` and no approver makes " +
        'no request and goes on as approved: with no `approve` edge it takes every out-edge, the rejecting one too.',
      hint:
        "Label the out-edge the approved request takes `label: 'approve'` and the rejected one " +
        "`label: 'reject'`, exactly as written.",
      rule: FLOW_APPROVAL_DECISION_UNROUTED,
    });
  }
  const resubmit = APPROVAL_BRANCH_LABELS.resubmit;
  for (const node of nodes) {
    if (node.type !== APPROVAL_REVISE_NODE_TYPE || typeof node.id !== 'string') continue;
    const labels = new Set(
      edges
        .filter((e) => e.source === node.id && e.type !== 'fault')
        .flatMap((e) => (typeof e.label === 'string' && e.label !== '' ? [e.label] : [])),
    );
    if (labels.size === 0 || labels.has(resubmit)) continue;
    findings.push({
      severity: 'error',
      where: `${at} · revise window '${node.id}'`,
      ...(sites?.nodes.get(node) ? { path: sites.nodes.get(node)!.path } : {}),
      message:
        `revise window '${node.id}' has no out-edge labelled '${resubmit}' ` +
        `(its out-edge labels: ${[...labels].map((l) => `'${l}'`).join(', ')}). A resubmit is routed by an exact ` +
        'edge label, so a request returned for changes could not be submitted again.',
      hint: `Label the out-edge that leads back to the approval \`label: '${resubmit}'\`, exactly as written.`,
      rule: FLOW_APPROVAL_DECISION_UNROUTED,
    });
  }
}

/**
 * An `http` node with no timer at all: the executor arms one only when
 * `config.timeoutMs` is a positive number (`timeoutMs ? setTimeout : undefined`
 * in `service-automation` `builtin/http-nodes.ts`, so `0` arms none), and the
 * engine races a node against its node-level `timeoutMs` only when that is
 * positive (`dag-traversal.ts`). With neither, an endpoint that never answers
 * holds the run — and a record-triggered run holds the save that started it —
 * for as long as the transport waits. A warning, not an error: the run is
 * held, not lost.
 *
 * A `durable: true` node is not reported: it enqueues onto the HTTP outbox and
 * returns, and on the save path its no-outbox fallback is sent in the
 * background, so the run does not wait on the endpoint. Its one waiting arm —
 * no outbox wired, off the save path — is a deployment fact this lint cannot
 * see.
 */
function scanHttpTimeouts(at: string, nodes: AnyRec[], findings: FlowLintFinding[], sites?: FlowNodeSites): void {
  const armed = (v: unknown) => typeof v === 'number' && v > 0;
  for (const node of nodes) {
    if (node.type !== 'http') continue;
    const cfg = (node.config ?? {}) as AnyRec;
    if (armed(cfg.timeoutMs) || armed(node.timeoutMs) || cfg.durable === true) continue;
    const nodeId = typeof node.id === 'string' ? node.id : 'http';
    // A number here is not positive (`armed` said so): it arms no timer.
    const what = typeof cfg.timeoutMs === 'number'
      ? `sets \`config.timeoutMs: ${cfg.timeoutMs}\`, which arms no timer`
      : 'sets no `config.timeoutMs`';
    findings.push({
      severity: 'warning',
      where: `${at} · node '${nodeId}' (http)`,
      ...(sites?.nodes.get(node) ? { path: `${sites.nodes.get(node)!.path}.config` } : {}),
      message:
        `http node '${nodeId}' ${what} and no node-level \`timeoutMs\`, so the call has no timeout: an endpoint ` +
        'that never answers holds the run, and a record-triggered run holds the save that started it.',
      hint: 'Set `config.timeoutMs` to a positive number of milliseconds, e.g. `timeoutMs: 10000`.',
      rule: FLOW_HTTP_TIMEOUT_MISSING,
    });
  }
}

function scanApprovalReviseLoops(
  at: string,
  nodes: AnyRec[],
  edges: AnyRec[],
  findings: FlowLintFinding[],
): void {
  const approvals = nodes.filter((n) => n.type === APPROVAL_NODE_TYPE);
  if (approvals.length === 0) return;
  const nodeIds = new Set(nodes.map((n) => (typeof n.id === 'string' ? n.id : '')).filter(Boolean));
  const nodeTypeById = new Map<string, string>(
    nodes
      .filter((n) => typeof n.id === 'string')
      .map((n) => [n.id as string, typeof n.type === 'string' ? n.type : '']),
  );
  const outEdges = new Map<string, AnyRec[]>();
  for (const e of edges) {
    const src = typeof e.source === 'string' ? e.source : '';
    if (!src) continue;
    if (!outEdges.has(src)) outEdges.set(src, []);
    outEdges.get(src)!.push(e);
  }

  for (const a of approvals) {
    const aid = typeof a.id === 'string' ? a.id : '';
    if (!aid) continue;
    const reviseTargets = edges
      .filter((e) => e.source === aid && edgeLabelOf(e) === 'revise')
      .map((e) => (typeof e.target === 'string' ? e.target : ''))
      .filter((t) => t && nodeIds.has(t));
    if (reviseTargets.length === 0) continue; // only approvals that declare a revise branch
    const where = `${at} \u00b7 approval '${aid}'`;

    // #3823 / amended ADR-0044 \u2014 the revise window must be the service-owned
    // pause. `error`, under this module's stated bar ("the runtime refuses"):
    // `ApprovalService.sendBack` refuses any other target before it mutates
    // anything, so on this metadata send-back cannot run at all. Before that
    // refusal existed the shape was worse than dead \u2014 the pause landed on a
    // node anyone holding the run id could resume, walking the resubmit
    // back-edge with no submitter check and no audit row.
    for (const target of reviseTargets) {
      const targetType = nodeTypeById.get(target) ?? '';
      if (targetType === APPROVAL_REVISE_NODE_TYPE) continue;
      findings.push({
        where,
        severity: 'error',
        message:
          `has a 'revise' out-edge into node '${target}' of type '${targetType || '(untyped)'}' \u2014 the revise ` +
          `window must be an '${APPROVAL_REVISE_NODE_TYPE}' node. Send-back parks the run there while the ` +
          `record is unlocked, and only the approvals service may continue it (submitter-only, audited, and ` +
          `refusing a colliding pending request); \`sendBack\` refuses any other target, so this flow's ` +
          `revise branch cannot run.`,
        // [#22161] One remedy line. What ends the window, and why ADR-0044's
        // amendment moved it off `wait`, are
        // `os explain flow-approval-revise-target-not-service-owned`.
        hint: `Set node '${target}' to \`type: '${APPROVAL_REVISE_NODE_TYPE}'\` and drop any \`waitEventConfig\`.`,
        rule: FLOW_APPROVAL_REVISE_TARGET_NOT_SERVICE_OWNED,
      });
    }

    // maxRevisions:0 alongside a revise edge is self-contradictory — send-back is
    // disabled, so the branch always auto-rejects and never actually runs.
    const cfg = (a.config ?? {}) as AnyRec;
    if (cfg.maxRevisions === 0) {
      findings.push({
        where,
        message:
          `declares a 'revise' out-edge but \`maxRevisions: 0\` disables send-back — every revise ` +
          `auto-rejects, so the revise branch never runs.`,
        hint:
          `Set \`maxRevisions\` >= 1 to allow N send-backs before auto-reject, or drop the 'revise' edge ` +
          `if send-back isn't intended (ADR-0044).`,
        rule: FLOW_APPROVAL_REVISE_DISABLED,
      });
    }

    // BFS from the revise target(s) over ALL edges; collect edges returning to
    // the approval (target === aid). A declared loop has >=1 such edge typed `back`.
    const seen = new Set<string>(reviseTargets);
    const queue = [...reviseTargets];
    const returnEdges: AnyRec[] = [];
    while (queue.length) {
      const cur = queue.shift()!;
      for (const e of outEdges.get(cur) ?? []) {
        if (e.target === aid) returnEdges.push(e);
        const t = typeof e.target === 'string' ? e.target : '';
        if (t && nodeIds.has(t) && !seen.has(t)) {
          seen.add(t);
          queue.push(t);
        }
      }
    }

    if (returnEdges.length === 0) {
      findings.push({
        where,
        message:
          `has a 'revise' out-edge but no path loops back to it — the submitter reworks the record with ` +
          `nowhere to resubmit, so the revise branch dead-ends. (registerFlow accepts this — it's a valid DAG.)`,
        hint:
          `Close the loop: the 'revise' edge should reach an '${APPROVAL_REVISE_NODE_TYPE}' node whose resubmit ` +
          `edge returns to '${aid}' marked \`type: 'back'\` (ADR-0044). See examples/app-showcase ` +
          `showcase_budget_approval.`,
        rule: FLOW_APPROVAL_REVISE_DEAD_END,
      });
    } else if (!returnEdges.some((e) => e.type === 'back')) {
      findings.push({
        where,
        message:
          `has a 'revise' loop that returns to it, but the closing edge isn't declared \`type: 'back'\` — ` +
          `registerFlow rejects this as an un-declared cycle.`,
        hint:
          `Mark the resubmit edge (whose target is '${aid}') \`type: 'back'\` so cycle validation skips it ` +
          `while it still traverses at runtime; \`maxRevisions\` guards the loop (ADR-0044).`,
        rule: FLOW_APPROVAL_REVISE_UNMARKED_BACKEDGE,
      });
    }
  }
}

/**
 * The minimal `catch` region, measured end to end on the real `AutomationEngine`
 * (commit 8ed9c54b4), prescribed by both containment rules' `fix:` lines and
 * written out in `content/docs/automation/flows.mdx` (§"Per-iteration
 * containment"), so a change to the spelling here changes that page too.
 *
 * `catch` cannot be empty: `FlowRegionSchema.nodes` is `.min(1)`
 * (`control-flow.zod.ts:142`), so `catch: {}` and `catch: { nodes: [] }` are
 * both refused by the parse. The shortest handler that works is one bare
 * `assignment` node with no `config` at all — its descriptor declares no
 * `required` keys and its executor with no assignments sets nothing and returns
 * success. `edges` may be omitted (it defaults to `[]`), and `errorVariable` may
 * be omitted (it defaults to `$error`).
 *
 * [#22161] Only the spelling rides the `fix:` line. Why it is the shortest, the
 * two empty spellings the parse refuses, and what may be omitted are the two
 * rules' `os explain` entries, which spell the same region (the containment
 * tests hold each entry to this constant).
 */
const MINIMAL_CATCH_REGION = "`catch: { nodes: [ { id: 'handled', type: 'assignment', label: 'Handled' } ] }`";

/**
 * Is this value a region dictionary — `{ nodes: [...] }` — as authored?
 *
 * Read raw rather than parsed, like the rest of this module: `FlowNodeSchema.config`
 * is an open `z.record`, so a region arrives as an ordinary record even in a
 * parsed stack, and this file promises never to throw on a malformed one.
 */
function regionNodesOf(value: unknown): AnyRec[] | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const nodes = (value as AnyRec).nodes;
  return Array.isArray(nodes) ? (nodes as AnyRec[]) : undefined;
}

/**
 * #14394 rule A — a `loop` body that runs a fallible node with no `try_catch`
 * between the loop and that node.
 *
 * The judgement is **ancestry, not depth**: a `try_catch` two levels down inside
 * a `parallel` branch still contains what it wraps, and a fallible node three
 * levels down with no `try_catch` on the path to the loop still kills the sweep.
 * So the descent from a loop body reports a fallible node and otherwise walks on
 * through any container, with two stops:
 *
 *  - **`try_catch` — stop.** Everything below it is contained (see
 *    {@link TRY_CATCH_NODE_TYPE} for why a catch-less one counts here and is
 *    reported by rule B instead). One finding per fallible node, never two.
 *  - **a nested `loop` — stop.** That loop is its own subject: it appears as a
 *    node of its own graph in {@link collectFlowGraphs}, this scan runs per
 *    graph, and it is judged there. Without the stop every fallible node in a
 *    nested body would be reported once per enclosing loop, and the finding that
 *    matters — the innermost loop, where the wrap belongs — would be the one
 *    buried in duplicates.
 *
 * Loops with **no `body`** are skipped entirely: `LoopConfigSchema.body` is
 * optional (`control-flow.zod.ts:216`) and a body-less `loop` is the legacy
 * flat-graph form, which has no region to judge.
 */
function scanUncontainedLoopBodies(
  at: string,
  nodes: AnyRec[],
  findings: FlowLintFinding[],
): void {
  for (const node of nodes) {
    if (node.type !== LOOP_NODE_TYPE) continue;
    const bodyNodes = regionNodesOf(((node.config ?? {}) as AnyRec).body);
    if (!bodyNodes) continue;
    const loopId = typeof node.id === 'string' && node.id ? node.id : '(unnamed loop)';

    const visit = (region: AnyRec[], trail: string, depth: number): void => {
      if (depth > MAX_REGION_DEPTH) return;
      for (const child of region) {
        if (!child || typeof child !== 'object') continue;
        const type = typeof child.type === 'string' ? child.type : '';
        if (type === TRY_CATCH_NODE_TYPE || type === LOOP_NODE_TYPE) continue;

        const childId = typeof child.id === 'string' && child.id ? child.id : '(unnamed node)';
        if (FALLIBLE_NODE_TYPES.has(type)) {
          findings.push({
            where: `${at} · ${trail} · node '${childId}' (${type})`,
            message:
              `runs inside loop '${loopId}' with no \`try_catch\` between them — a '${type}' node can return ` +
              `\`success: false\` or throw, and the loop body's failure propagates straight out of the ` +
              `container (\`loop-node.ts\` iterates with a bare \`await\` and has no \`try\`/\`catch\` at all). ` +
              `The first failing item therefore ends the whole run: every later item is never processed, and ` +
              `the work already done is not even reported (measured on the real engine — a 5-item sweep ` +
              `failing at item 3 touched 3 items and reported \`acted: 0\`).`,
            // [#22161] One remedy line: where the node goes and the minimal
            // `catch`. The empty spellings the parse refuses, the measurement,
            // fail-fast as a legitimate reading and the docs section are
            // `os explain flow-loop-body-uncontained`. The tracker ids stay OUT
            // of the runtime string and the entry (`check:doc-authoring`); the
            // docblock on {@link FLOW_LOOP_BODY_UNCONTAINED} carries them.
            hint:
              `Move this node into the \`try\` region of a \`type: 'try_catch'\` node inside the loop body, ` +
              `with ${MINIMAL_CATCH_REGION}.`,
            // Warning, not `error`: see the severity policy at the top of this
            // file. Fail-fast on the first bad row is a real intent this rule
            // cannot distinguish from an oversight.
            rule: FLOW_LOOP_BODY_UNCONTAINED,
          });
          continue;
        }

        // Any other container (`parallel` today; whatever the protocol adds
        // next) is walked through: its region slots come from the one shared
        // table, so a new construct is descended without editing this rule.
        const slots = REGION_SLOTS.get(type);
        if (!slots) continue;
        const cfg = (child.config ?? {}) as AnyRec;
        for (const slot of slots) {
          const value = cfg[slot];
          if (Array.isArray(value)) {
            // A `many` slot (`parallel.config.branches`) — an array of regions.
            value.forEach((branch, index) => {
              const branchNodes = regionNodesOf(branch);
              if (branchNodes) visit(branchNodes, `${trail} → ${type} '${childId}' branch ${index}`, depth + 1);
            });
            continue;
          }
          const slotNodes = regionNodesOf(value);
          if (slotNodes) visit(slotNodes, `${trail} → ${type} '${childId}' ${slot}`, depth + 1);
        }
      }
    };

    visit(bodyNodes, `loop '${loopId}' body`, 0);
  }
}

/**
 * #14394 rule B — a `try_catch` with no `catch` region, anywhere in the flow.
 *
 * Measured (commit 8ed9c54b4): the container fails through, and the run is byte-identical
 * to the one with no `try_catch` at all. `retry`, when present, only delays it.
 *
 * A `catch` that is PRESENT but malformed is deliberately not this rule's
 * business: `catch: {}` and `catch: { nodes: [] }` are refused by the parse
 * itself, loudly, with the schema's own message. Lint speaks for the shape the
 * schema accepts and the runtime then makes useless.
 */
function scanTryCatchWithoutCatch(
  at: string,
  nodes: AnyRec[],
  findings: FlowLintFinding[],
): void {
  for (const node of nodes) {
    if (node.type !== TRY_CATCH_NODE_TYPE) continue;
    const cfg = (node.config ?? {}) as AnyRec;
    if (cfg.catch !== undefined) continue;
    const nodeId = typeof node.id === 'string' && node.id ? node.id : '(unnamed node)';
    const hasRetry = (cfg as AnyRec).retry !== undefined;
    findings.push({
      where: `${at} · node '${nodeId}' (${TRY_CATCH_NODE_TYPE})`,
      message:
        `declares no \`catch\` region, so it contains NOTHING — when the \`try\` region fails the container ` +
        `fails with it and the failure propagates exactly as if the nodes had never been wrapped (measured: ` +
        `the no-\`catch\` run and the unwrapped control produce identical output).` +
        (hasRetry
          ? ' Its `retry` policy re-runs the `try` region first, which delays that outcome rather than changing it.'
          : '') +
        ` Inside a \`loop\` body this is the silent one: the author has recognised the hazard, wrapped the ` +
        `node, and still loses every item after the first failure.`,
      // [#22161] One remedy line. Retry-then-fail as a legitimate reading, the
      // empty spellings the parse refuses and the docs section are
      // `os explain flow-try-catch-without-catch`.
      hint: `Add a \`catch\` region; the shortest handler that works is ${MINIMAL_CATCH_REGION}.`,
      // Warning, not `error`: retry-then-fail is a real reading of this shape.
      rule: FLOW_TRY_CATCH_WITHOUT_CATCH,
    });
  }
}

/**
 * Lint every flow for known authoring anti-patterns — its own graph AND every
 * nested ADR-0031 region (#5383). Returns a (possibly empty) list of findings;
 * never throws. A finding marked `severity: 'error'` fails the build, and since
 * #5383 it can be raised by a node inside a `loop` body too.
 */
/**
 * {@link FLOW_NODE_UNREACHABLE}: a top-level node no edge path from the start
 * node reaches, one `error` finding per node.
 *
 * The engine runs a flow from its first `start` node and follows out-edges from
 * there (`service-automation`'s `executeNode` → `traverseNext`); nothing else
 * schedules a top-level node. So a node no path reaches (an edge forgotten while
 * wiring, a node left behind when its in-edges were deleted) registers,
 * publishes, reports itself configured and never runs: inert on every run,
 * which is this module's bar for `error`.
 *
 * Why lint and not the flow parse: the save door parses `FlowSchema` on every
 * save, a draft included, and the Studio designer produces this shape mid-edit
 * (removing a node that has more or fewer than one in-edge and out-edge drops
 * its edges without bridging them, which leaves its successors unwired). A
 * parse refusal would refuse that draft. As a finding here it fails `os lint` /
 * `os build`, and on the runtime authoring gate (`runtimeTypes: ['flow']`) a
 * live save and a publish, while a draft is kept with it in `_diagnostics`.
 *
 * Scope, declared rather than discovered:
 *
 *  - The top-level graph only (see the call site).
 *  - A flow with no `start` node is not judged here: nothing is reached from
 *    nothing, and {@link FLOW_START_NODE_MISSING} names that defect.
 *  - Every edge counts, whatever its `type` or `condition`: a `fault` edge or a
 *    conditional edge is a path the engine can take.
 *  - A flow with an edge whose endpoint names no top-level node is not judged:
 *    the flow parse refuses that edge, and the node it was meant to reach would
 *    be reported a second time, for the same fault, under a cure (add an edge)
 *    that is not the one to apply.
 *  - A `boundary_event` is exempt, and so is a node reached only through one: it
 *    is attached to its host by `boundaryConfig.attachedToNodeId`, not entered by
 *    an edge, and its own contract owns its refusal.
 */
function scanUnreachableNodes(
  flowName: string,
  nodes: AnyRec[],
  edges: AnyRec[],
  findings: FlowLintFinding[],
): void {
  const start = nodes.find((n) => n.type === 'start');
  if (!start || typeof start.id !== 'string') return;
  const ids = new Set(nodes.map((n) => n.id).filter((id): id is string => typeof id === 'string'));
  const outgoing = new Map<string, string[]>();
  for (const e of edges) {
    if (typeof e.source !== 'string' || typeof e.target !== 'string') return;
    if (!ids.has(e.source) || !ids.has(e.target)) return;
    const targets = outgoing.get(e.source) ?? [];
    targets.push(e.target);
    outgoing.set(e.source, targets);
  }
  const reached = new Set<string>();
  const visit = (from: readonly string[]): void => {
    const queue = [...from];
    while (queue.length > 0) {
      const id = queue.shift()!;
      if (reached.has(id)) continue;
      reached.add(id);
      queue.push(...(outgoing.get(id) ?? []));
    }
  };
  visit([start.id]);
  visit(nodes.filter((n) => n.type === 'boundary_event' && typeof n.id === 'string').map((n) => n.id as string));
  for (const node of nodes) {
    if (typeof node.id !== 'string' || reached.has(node.id)) continue;
    findings.push({
      where: `flow '${flowName}' · node '${node.id}' (${String(node.type)})`,
      message:
        `no edge path leads to this node from the start node '${start.id}', so it never runs: a run starts ` +
        `at the start node and follows edges, and the flow still registers and reports itself as configured.`,
      // A second `start` node is unreached by construction (a run starts at the
      // first one), and an edge into it is not the cure: remove the extra start.
      hint: node.type === 'start'
        ? `A run starts at the first start node only: delete this extra start node, and wire what follows it from a node that runs.`
        : `Add an edge into it from a node that runs, or delete the node.`,
      rule: FLOW_NODE_UNREACHABLE,
      severity: 'error',
    });
  }
}

/**
 * The node type a run begins at, read from the spec's node type enum rather
 * than restated: the engine's registration check (`validateStartNode` in
 * `service-automation`'s `flow-registration-checks.ts`) and every run look up
 * the first node of this type.
 */
const START_NODE_TYPE = FlowNodeAction.enum.start;

/**
 * {@link FLOW_START_NODE_MISSING}: a flow whose top-level `nodes` hold no
 * `start` node, one `error` finding per flow.
 *
 * The engine begins every run at the flow's first `start` node and follows
 * edges from there; nothing else schedules a top-level node. Without one,
 * every trigger and every explicit run is refused (`FLOW_NO_START_NODE`), and
 * since #32273 the engine refuses to register the flow at all
 * (`validateStartNode`). So the flow is dead on every run, which is this
 * module's bar for `error`.
 *
 * Why lint and not the flow parse: the reason {@link scanUnreachableNodes}
 * gives. The save door parses `FlowSchema` on every save, a draft included, and
 * a designer draft may hold no start node mid-edit. As a finding here it fails
 * `os lint` / `os build`, and on the runtime authoring gate
 * (`runtimeTypes: ['flow']`) a live save and a publish, while a draft is kept
 * with it in `_diagnostics`.
 *
 * Scope, matching the engine's check exactly:
 *
 *  - Zero `start` nodes only. More than one is not this rule: the engine
 *    registers that flow and runs from the first, and
 *    {@link FLOW_NODE_UNREACHABLE} names each extra start node.
 *  - The top-level graph only: a region body is entered at its single entry
 *    node, not at a `start` node.
 *  - A flow whose `nodes` is not a list is not judged: the flow parse refuses
 *    it first.
 */
function scanStartNodeMissing(flowName: string, rawNodes: unknown, nodes: AnyRec[], findings: FlowLintFinding[]): void {
  if (!Array.isArray(rawNodes)) return;
  if (nodes.some((n) => n.type === START_NODE_TYPE)) return;
  const types = [...new Set(nodes.map((n) => String(n.type)))];
  const found = nodes.length === 0
    ? 'the list is empty'
    : `found ${nodes.length} node(s), of type ${types.map((t) => `\`${t}\``).join(', ')}`;
  findings.push({
    where: `flow '${flowName}' · nodes`,
    message:
      `the flow's top-level \`nodes\` hold no \`${START_NODE_TYPE}\` node (${found}), so it can never run: a run ` +
      `begins at the start node and follows edges from there, and the automation engine refuses to register the flow.`,
    hint:
      `Add a node with \`type: '${START_NODE_TYPE}'\` to the top-level \`nodes\` and an edge from it to the first step; ` +
      `a record-change or schedule flow declares its trigger in that node's \`config\`.`,
    rule: FLOW_START_NODE_MISSING,
    severity: 'error',
  });
}

/**
 * The start-node `triggerType` tokens that run a flow after a record change:
 * the record-change trigger's grammar, after-phase only. The trigger's hook
 * handler awaits the run, so the save that fired it answers when the run does.
 */
const AFTER_RECORD_CHANGE_TRIGGER = /^record-after-(create|insert|update|delete|write)$/;

/**
 * The builtin node types that call an outside system inline, each with the
 * fix its finding names. The engine's registration check holds the same two:
 * `http` (inline unless `config.durable: true`) and `connector_action` (no
 * background path).
 */
const INLINE_CALLOUT_FIX: ReadonlyMap<string, string> = new Map([
  ['http', 'Set `durable: true` on the node. Where a messaging HTTP outbox is wired, the request is queued there and retried in the background, so the save does not wait for it; where none is wired, a run on the save path sends it once in the background, unretried, and does not wait for it either.'],
  ['connector_action', 'Remove the retry around it, or run the flow on demand or on a schedule instead of after the save: a connector action has no background delivery path. An `http` node with `durable: true` fits only a call that needs no credential, because a credential must not go in the url or headers of an `http` node.'],
]);

/**
 * {@link FLOW_AFTER_SAVE_INLINE_RETRY}: one `error` finding per inline outbound
 * call that is retried in a flow running after a record change.
 *
 * The save waits for an after-trigger run, so a failing call that is retried
 * holds the user's save for every attempt and every backoff delay. Two things
 * retry a node inline: a `try_catch` whose `retry.maxRetries` is at least 1
 * (its `try` region, at any depth) and the flow's `errorHandling.strategy:
 * 'retry'` (the whole run). A before-trigger, schedule, API or manual flow is
 * not judged, nor is an inline call nothing retries.
 */
function scanAfterSaveInlineRetry(flowName: string, flow: AnyRec, nodes: AnyRec[], findings: FlowLintFinding[]): void {
  const start = nodes.find((n) => n.type === START_NODE_TYPE);
  // Trimmed as the record-change trigger trims it (`triggerTypeToHookEvents`): a token it binds is judged.
  const rawTrigger = (start?.config as AnyRec | undefined)?.triggerType;
  const triggerType = typeof rawTrigger === 'string' ? rawTrigger.trim() : undefined;
  if (triggerType === undefined || !AFTER_RECORD_CHANGE_TRIGGER.test(triggerType)) return;
  const eh = (flow.errorHandling ?? undefined) as AnyRec | undefined;
  const flowRetries = eh?.strategy === 'retry' && typeof eh.maxRetries === 'number' ? eh.maxRetries : 0;

  const visit = (list: AnyRec[], retriedBy: string | undefined, depth: number): void => {
    for (const node of list) {
      const type = typeof node.type === 'string' ? node.type : '';
      const cfg = (node.config ?? undefined) as AnyRec | undefined;
      const fix = INLINE_CALLOUT_FIX.get(type);
      if (fix && retriedBy && !(type === 'http' && cfg?.durable === true)) {
        findings.push({
          where: `flow '${flowName}' · node '${String(node.id)}'`,
          message:
            `node '${String(node.id)}' (\`${type}\`) calls an outside system inline and is retried by ${retriedBy}. ` +
            `The flow runs after a record change (\`${triggerType}\`) and the save waits for the run, so a failing ` +
            `call holds the user's save for every attempt and every backoff delay; the automation engine refuses ` +
            `to register the flow.`,
          hint: fix,
          rule: FLOW_AFTER_SAVE_INLINE_RETRY,
          severity: 'error',
        });
      }
      if (depth >= MAX_REGION_DEPTH) continue;
      for (const key of ownRegionKeys(type)) {
        const value = cfg?.[key];
        const regions = Array.isArray(value) ? value : [value];
        const tryRetry = type === 'try_catch' && key === 'try' ? (cfg?.retry as AnyRec | undefined)?.maxRetries : undefined;
        const by = retriedBy
          ?? (typeof tryRetry === 'number' && tryRetry >= 1
            ? `\`try_catch\` '${String(node.id)}' (\`retry.maxRetries: ${tryRetry}\`)`
            : undefined);
        for (const region of regions) {
          if (!region || typeof region !== 'object') continue;
          visit(recordsOf((region as AnyRec).nodes), by, depth + 1);
        }
      }
    }
  };
  visit(
    nodes,
    flowRetries >= 1 ? `the flow's \`errorHandling\` (\`strategy: 'retry'\`, \`maxRetries: ${flowRetries}\`)` : undefined,
    0,
  );
}

export function lintFlowPatterns(stack: AnyRec): FlowLintFinding[] {
  const findings: FlowLintFinding[] = [];
  // Built once per stack, read by (f') below for every `multi` update.
  const storedInputs = storedInputsByObject(stack);
  const flowList: readonly unknown[] = Array.isArray(stack.flows) ? stack.flows : [];
  for (const flow of recordsOf(stack.flows)) {
    const flowName = typeof flow.name === 'string' ? flow.name : '(unnamed flow)';
    // [#34818] Labels and document paths for the findings that carry a user
    // sentence. A flow that is not an array member (a keyed map) has no
    // `flows[N]` path, so its findings keep `where` as their path.
    const flowIndex = flowList.indexOf(flow);
    const sites: FlowNodeSites = { flowLabel: flowDisplayLabel(flow, Math.max(flowIndex, 0)), nodes: new WeakMap() };
    if (flowIndex >= 0) {
      walkFlowNodes(flow, `flows[${flowIndex}]`).forEach(({ node, path }, i) => {
        sites.nodes.set(node, { label: flowNodeLabel(node, i), path });
      });
    }
    // `Array.isArray` proves the LIST, never its MEMBERS. A YAML `nodes:` item
    // left empty deserialises to `null`, and `nodes.find(n => n.type === …)`
    // four lines down dereferenced it (#16751). Read through `recordsOf` — the
    // one home for this coercion (`object-graph.ts`) — and note that THIS array
    // is also what goes to `collectFlowGraphs` below, never `flow.nodes` raw:
    // that producer is transparent about members (it forwards the caller's
    // array and re-exposes the same objects), so coercing only for the local
    // read relocates the crash into `packages/spec` instead of removing it —
    // measured on #15793, and measured again here.
    //
    // `edges` is the SAME reader one list over, and #16751 reached only the
    // node lists: `scanErrorLabelledEdges` read `.label` off each member and a
    // `null` edge threw out of a function contractually typed
    // `(stack) => Finding[]` (#16910). A linter that throws instead of
    // reporting takes the gate down on exactly the malformed document it
    // exists to catch, so the author gets a stack trace where a diagnostic
    // belongs. Same coercion, same home, and the same onward-handoff
    // condition: the COERCED array is what goes to `collectFlowGraphs` below.
    const nodes = recordsOf(flow.nodes);
    const edges = recordsOf(flow.edges);

    // (a) #1874 — date-equality time condition on a record-change start node.
    const start = nodes.find((n) => n.type === 'start');
    const startCfg = (start?.config ?? {}) as AnyRec;
    const triggerType = typeof startCfg.triggerType === 'string' ? startCfg.triggerType : '';
    if (triggerType.startsWith('record-')) {
      const src = conditionSource(startCfg.condition).trim();
      if (src && DATE_EQ.test(src)) {
        findings.push({
          where: `flow '${flowName}' · start condition`,
          message:
            `record-change trigger uses a date-EQUALITY time condition (\`${src}\`) — it only fires if the ` +
            `record happens to be written on that exact day, so unattended "N days before" rules never run.`,
          // [#22161] One remedy line: the declared sweep. The hand-written
          // alternative (a daily schedule plus a range query) is
          // `os explain flow-time-relative-antipattern`.
          hint:
            `Use a \`schedule\` flow instead: a start-node \`config.timeRelative\` descriptor with ` +
            `\`withinDays\` or \`offsetDays\` runs once per record whose date falls in the window.`,
          rule: FLOW_TIME_RELATIVE_ANTIPATTERN,
        });
      }
    }

    // (a4) #1888 / ADR-0049 / ADR-0073 D5 — a trigger that resolves NO USER at
    //      runtime (schedule, time-relative, api/webhook/queue) combined with an
    //      effective `runAs:'user'` (explicit, or unset → the spec default) is a
    //      CONFIGURATION ERROR: there is no user to scope to. Since #3760 the
    //      runtime REFUSES the data operation rather than running it unscoped, so
    //      this shape is a guaranteed run-time failure — which is why it fails the
    //      build instead of warning. Only flagged when the flow actually performs
    //      a data operation (otherwise `runAs` is moot and the run is fine).
    //
    //      This rule is necessary but NOT sufficient, and deliberately so: a
    //      record-change flow fired by a write that carried no user hits exactly
    //      the same refusal, but whether a given write carries a user is not
    //      knowable at authoring time. That case is caught at run time only
    //      (#3760) — do not try to approximate it here.
    //      #5633 — the data-node EVIDENCE is searched across every region, while
    //      the verdict stays flow-level. The two are at different altitudes on
    //      purpose: `runAs` is a flow property and the trigger is the start
    //      node's, so "is this flow unscoped" has exactly one answer per flow —
    //      but "does it touch data at all" is a question about the whole flow,
    //      and a `loop` body is as much part of it as the top level. The runtime
    //      agrees: `resolveRunAsIdentity` refuses a nested write for the same
    //      reason it refuses a top-level one; nesting depth is not a property it
    //      consults. Left top-level-only by #5383/#5635 because widening a
    //      build-GATING rule is its own change with its own blast radius — this
    //      is that change. The shape it was missing is the DEFAULT one for a
    //      scheduled data flow: query a set, loop it, write per item.
    //      #5693 — the message states the EFFECTIVE identity in one wording that
    //      is true of both authoring inputs, and does not branch on whether the
    //      author wrote `runAs` (see {@link RUNAS_EFFECTIVE_IDENTITY}).
    const runAs = typeof flow.runAs === 'string' ? flow.runAs : 'user';
    const userLessKind = userLessTriggerKind(flow, startCfg);
    if (userLessKind && runAs !== 'system') {
      const dataNode = findDataNodeAnywhere(nodes, edges);
      if (dataNode) {
        // The region is named in the MESSAGE, not in `where`: `where` says which
        // declaration is wrong (`flow 'x' · runAs`, unchanged), the message says
        // where to look for the node that proves it. A top-level hit adds nothing
        // here, so its wording carries no region clause (pinned in the tests).
        const at = dataNode.scope ? `, in ${dataNode.scope},` : '';
        findings.push({
          where: `flow '${flowName}' · runAs`,
          message:
            `${userLessKind}-triggered flow runs under ${RUNAS_EFFECTIVE_IDENTITY}, but a ${userLessKind} run ` +
            `has no trigger user — so its data node '${dataNode.node.id}' (${dataNode.node.type})${at} has no identity to scope to and ` +
            `will be REFUSED at run time.`,
          // [#22161] One remedy line. Why a user-less run is refused rather
          // than run unscoped, and the anonymous-endpoint exception, are
          // `os explain flow-runas-unscoped`.
          hint:
            `Declare \`runAs:'system'\` to make the elevation explicit and intended (the run reads/writes ` +
            `every record).`,
          rule: FLOW_RUNAS_UNSCOPED,
          severity: 'error',
        });
      }
    }

    // (a5) A flow with no start node never runs, and neither does a top-level
    //      node no edge path from the start node reaches. Both flow-level for
    //      the reason the trigger rules are: a run enters the top-level graph at
    //      its start node, and a region body is already single-entry
    //      (ADR-0031), so nothing one level down can be unreached.
    scanStartNodeMissing(flowName, flow.nodes, nodes, findings);
    // (a6) An outbound call retried inline on the save path of an after-trigger flow.
    scanAfterSaveInlineRetry(flowName, flow, nodes, findings);
    scanUnreachableNodes(flowName, nodes, edges, findings);

    // (b)–(e) #5383 — every graph in the flow, not just the top-level one: its
    //     own `nodes`/`edges` plus each nested ADR-0031 region, each scanned
    //     against ITS OWN edge list. `scope` is empty for the flow's own graph,
    //     so `at` is byte-identical to the old prefix there and only a nested
    //     finding gains the region breadcrumb. See the module header for why the
    //     per-region pairing and the region-strip below are load-bearing.
    for (const graph of collectFlowGraphs({
      // A cast, not a parse. `FlowNodeSchema.config` is an open `z.record`, so a
      // region's contents arrive as raw authored records even in a parsed stack —
      // a nested edge `condition` may still be a bare string where a top-level
      // one is an Expression envelope. Every rule below reads both
      // (`conditionSource`), and the walk itself only touches `type` / `config`.
      // The already-guarded arrays are passed rather than `flow` itself so a
      // non-array `nodes` still cannot throw: this function promises it never does.
      nodes: nodes as unknown as FlowNodeParsed[],
      edges: edges as unknown as FlowEdgeParsed[],
    })) {
      const at = graph.scope ? `flow '${flowName}' · ${graph.scope}` : `flow '${flowName}'`;
      // `recordsOf`, not `as unknown as AnyRec[]` (#16751) — the same reason as
      // in `findDataNodeAnywhere`: the top-level graph is clean by the coercion
      // at the call site above, and a nested region's node list arrives here
      // with only `Array.isArray` behind it.
      const graphNodes = recordsOf(graph.nodes);
      // `graph.edges` needed the identical repair, and it is NOT covered by the
      // coercion at the call site above: a nested region's edge list is read
      // out of a container's open `z.record` config by `collectFlowGraphs`
      // behind nothing but `Array.isArray` (`control-flow.zod.ts`, where the
      // node side is member-filtered since #16752 and the edge side is not), so
      // it reaches here carrying the producer's word about its members rather
      // than a check. Measured on this tree: a nested `body.edges` holding a
      // `null` threw from the same `scanErrorLabelledEdges` frame as the
      // top-level list did (#16910). Belt and braces, ⛔ not one repair twice.
      const graphEdges = recordsOf(graph.edges);

      // (b) #1315 — wrong interpolation syntax in any node's values. Double-brace
      //     `{{ }}` outside a text slot and a bare `$ref.x` are carried over from
      //     the formula template dialect / other platforms.
      for (const node of graphNodes) {
        const nodeWhere = `${at} · node '${node.id}' (${node.type})`;

        // (a2) #1874 — date-EQUALITY (`==`/`$eq`/`$in`) against a time value in a
        //      query filter. A scheduled flow that filters this way silently matches
        //      nothing; the robust shape is a `$gte`/`$lt` day window.
        const cfg = (node.config ?? {}) as AnyRec;
        if (cfg.filter) scanFilterForDateEquality(cfg.filter, `${nodeWhere} filter`, findings);

        // (a3) #1870 — a node-config key naming a non-existent capability (there is
        //      no aggregate node) is silently ignored at runtime, so the node
        //      computes nothing. Point the author at the data-layer equivalent.
        for (const key of Object.keys(cfg)) {
          if (PHANTOM_AGG_KEYS.has(key)) {
            findings.push({
              where: nodeWhere,
              message:
                `node config has \`${key}\` — the automation engine has no aggregate node, so \`${key}\` is ` +
                `silently ignored and this node computes nothing at runtime.`,
              hint:
                `Aggregation belongs in the data layer: use \`Field.summary\` for a cross-object rollup ` +
                `(sum/count of children), or \`Field.formula\` for a per-record computed value.`,
              rule: FLOW_PHANTOM_AGGREGATION,
            });
          }
        }

        // Region-STRIPPED, by THIS node type's own slots (#16405). The scan is
        // recursive and a container's config physically contains every
        // descendant's, which the walk above already visits in its own right:
        // without the strip a `{{ }}` in a loop body would be reported twice —
        // once here against the `loop`, once against the node that carries it.
        // With it, the count stays 1 and the finding lands on the right node
        // (before #5383 it landed only on the container).
        //
        // `ownRegionKeys(node.type)` rather than the flat union of every region
        // key on ANY node type, which is what this call site passed until #16405
        // by taking `stripRegions`' default. That union deleted `body` from every
        // node's view — and `body` is `loop`'s region slot AND the canonical
        // request payload on an `http` node, so the whole of an `http` node's
        // payload was invisible to both rules below. That is a key where an
        // unresolved reference has an outbound consequence: a `{{ }}` or a bare
        // `$ref.x` in a literal `body` ships to the endpoint as literal text
        // (since #19939 the body is a value slot, and both hints name its CEL
        // envelope). Remove fewer than the
        // node's own slots and the double-count returns; remove more and a key
        // that was never a region is deleted unread.
        //
        // [#22110] And WITHOUT the node's text slots, which read `{{ }}`: a
        // double brace there is the spelling, and their own bare-`$` check
        // below prescribes the hole.
        // [#19939] Each string also carries its key path, so the bare-`$` hint
        // can ask whether it sits in a value slot (see `valueSlotRefusalAt`).
        const templateConfig = withoutTextSlots(node.type, stripRegions(node.config, ownRegionKeys(node.type)));
        const strings: ConfigString[] = [];
        collectTemplateStrings(templateConfig, undefined, strings);
        for (const { value: str, path } of strings) {
          // [#19939] In a value slot both hints name the CEL envelope the
          // value-slot judge accepts, asked at the string's own position;
          // everywhere else nothing resolves a reference (#19939 S7 deleted
          // the single-brace interpolator), and they say so.
          const at: ValueSlotPosition = { nodeType: String(node.type), config: templateConfig, path };
          const valueSlot = DOUBLE_BRACE.test(str) || BARE_DOLLAR_REF.test(str)
            ? valueSlotRefusalAt(at.nodeType, at.config, at.path)?.label
            : undefined;
          // [#19939] At a node's literal (a notify `sourceObject`, an http
          // `method`, …) neither dialect resolves: one hint for both
          // findings, naming the value itself.
          const literal = literalAt(at.nodeType, path);
          if (literal !== undefined) {
            if (DOUBLE_BRACE.test(str)) {
              findings.push({
                where: nodeWhere,
                message: `double-brace interpolation \`${str.trim().slice(0, 80)}\` — \`${literal.at}\` is a literal, read as written.`,
                hint: literal.hint,
                rule: FLOW_DOUBLE_BRACE_INTERP,
              });
            }
            if (BARE_DOLLAR_REF.test(str)) {
              findings.push({
                where: nodeWhere,
                message: `\`${str.trim().slice(0, 80)}\` looks like a reference written as a literal — a bare \`$ref.field\` at \`${literal.at}\` is NOT resolved: it is read as written.`,
                hint: literal.hint,
                rule: FLOW_BARE_DOLLAR_REF,
              });
            }
            continue;
          }
          if (DOUBLE_BRACE.test(str)) {
            findings.push({
              where: nodeWhere,
              message: valueSlot === undefined
                ? `double-brace interpolation \`${str.trim().slice(0, 80)}\` — nothing renders a template here: this flow node value is read as written.`
                : `double-brace interpolation \`${str.trim().slice(0, 80)}\` — the ${valueSlot} reads a CEL value envelope, not a template.`,
              hint: valueSlot === undefined ? ELSEWHERE_HINT : valueSlotDoubleBraceHint(str, at),
              rule: FLOW_DOUBLE_BRACE_INTERP,
            });
          }
          if (BARE_DOLLAR_REF.test(str)) {
            findings.push({
              where: nodeWhere,
              message: valueSlot === undefined
                ? `\`${str.trim().slice(0, 80)}\` looks like a reference written as a literal — a bare \`$ref.field\` is NOT resolved: this flow node value is read as written.`
                : `\`${str.trim().slice(0, 80)}\` looks like a reference written as a literal — a bare \`$ref.field\` in the ${valueSlot} is NOT evaluated.`,
              hint: valueSlot === undefined
                ? ELSEWHERE_HINT
                : valueSlotBareDollarHint(str, at),
              rule: FLOW_BARE_DOLLAR_REF,
            });
          }
        }
        // [#22110] The text slots' own bare-`$` check: read OUTSIDE their
        // `{{ }}` holes, where a `$name.path` is the hole's correct content —
        // [#22477] when the engine binds its root; otherwise the hint carries
        // the judge's remedy, never a hole the judge refuses.
        for (const slot of flowNodeTextSlotSources(String(node.type), node.config)) {
          const outsideHoles = slot.source.replace(/\{\{[^}]*\}\}/g, '');
          if (BARE_DOLLAR_REF.test(outsideHoles)) {
            findings.push({
              where: nodeWhere,
              message: `\`${slot.source.trim().slice(0, 80)}\` looks like a reference written as a literal — a bare \`$ref.field\` in the ${slot.label} is NOT rendered.`,
              hint: textSlotBareDollarHint(outsideHoles),
              rule: FLOW_BARE_DOLLAR_REF,
            });
          }
        }
      }

      // (c) ADR-0044 — approval send-back-for-revision loop footguns.
      scanApprovalReviseLoops(at, graphNodes, graphEdges, findings);

      // (c') An approval without an `approve` and a `reject` out-edge cannot
      //      send each decision its own way; an http node without a timeout can
      //      hold its run indefinitely.
      scanApprovalDecisionEdges(at, graphNodes, graphEdges, findings, sites);
      // (c'') ADR-0019 amendment R6 ▲7 — `restorePriorValues` where it cannot
      //       act, and a reject that leads on to more approval with it on.
      scanApprovalRestore(flow, flowName, at, graphNodes, graphEdges, findings, (n) => sites.nodes.get(n)?.path);
      scanHttpTimeouts(at, graphNodes, findings, sites);
      scanScreenOptionTypes(at, graphNodes, findings, (n) => sites.nodes.get(n)?.path);

      // (d) #3863 — an edge labelled like an error path but typed 'default' is an
      //     unconditional out-edge: the handler runs on every SUCCESS, in parallel
      //     with the real path, and never on a failure.
      scanErrorLabelledEdges(at, graphNodes, graphEdges, findings);

      // (e) #4414 — a decision that declares a branch it cannot route: an
      //     unclaimable branch label, an unconditional sibling that runs anyway,
      //     or a self-contradictory / duplicated `isDefault` marker.
      scanBranchRouting(at, graphNodes, graphEdges, findings, sites);

      // (f) #5482 — a `multi: true` write with nothing bounding it: the declared
      //     whole-object delete/update. Scanned per graph like the rest, which is
      //     what puts the loop-body sweep — the standard shape for a scheduled
      //     purge, and this rule's main habitat — in range (#5383/#5635).
      scanUnboundedBulkWrites(at, graphNodes, findings);

      // (f') A `multi: true` update whose `fields` set an input of a stored
      //      computed field on its target: refused by the engine whenever the
      //      computed value differs between matched rows (ADR-0058 Addendum II
      //      D3). Per graph, so the loop-body habitat is in range as for (f).
      scanBulkUpdatesMovingStoredInputs(at, graphNodes, storedInputs, findings);

      // (g) commit 8ed9c54b4 / #14394 — a `loop` body running a fallible node with no
      //     `try_catch` between the loop and it. Per graph like the rest, and
      //     that is what keeps the count right: every `loop` node belongs to
      //     exactly one graph, so its body is descended exactly once, and a
      //     nested loop is judged in its own graph rather than through its
      //     parent (see {@link scanUncontainedLoopBodies}).
      scanUncontainedLoopBodies(at, graphNodes, findings);

      // (h) commit 8ed9c54b4 / #14394 — the near-miss: a `try_catch` with no `catch`. Scanned
      //     everywhere, not only inside a loop: the container fails through
      //     wherever it is written. Inside a loop body it is the shape (g)
      //     deliberately treats as contained, so exactly one of the two rules
      //     ever speaks about a given node.
      scanTryCatchWithoutCatch(at, graphNodes, findings);
    }
  }
  scanCreateUpdatePairs(recordsOf(stack.flows), findings);
  return findings;
}

/**
 * JSON with object keys sorted at every depth, so two configs that differ only
 * in key order fingerprint alike.
 */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const r = v as AnyRec;
    return `{${Object.keys(r)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableJson(r[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** Node keys that name or place a node and change nothing it does. */
const COSMETIC_NODE_KEYS: ReadonlySet<string> = new Set(['id', 'label', 'description', 'position']);

/**
 * What a flow DOES: each non-start, non-end node whole (its `config`, and
 * every other key a node carries its work in, such as `connectorConfig`),
 * order insensitive, with the keys that only name or place it left out.
 * `undefined` for a flow with no such node.
 */
function flowActionSignature(nodes: AnyRec[]): string | undefined {
  const actions = nodes.filter((n) => n.type !== 'start' && n.type !== 'end');
  if (actions.length === 0) return undefined;
  return actions
    .map((n) => stableJson(Object.fromEntries(Object.entries(n).filter(([k]) => !COSMETIC_NODE_KEYS.has(k)))))
    .sort()
    .join('|');
}

/**
 * #35143 — two record-change flows on one object, one started after create
 * and one after update, that run the same steps. That is one rule written
 * twice: `record-after-write` binds both events in one flow, and two copies
 * drift the first time one is edited and the other is not. Advisory: both
 * copies run as written. The runtime publish gate judges one flow per write,
 * so this speaks on the CLI, where the stack holds both.
 */
function scanCreateUpdatePairs(flows: AnyRec[], findings: FlowLintFinding[]): void {
  const legOf = (t: unknown): 'create' | 'update' | undefined =>
    t === 'record-after-create' || t === 'record-after-insert' ? 'create'
    : t === 'record-after-update' ? 'update'
    : undefined;
  const pairs = new Map<string, { object: string; create?: string; update?: string }>();
  for (const flow of flows) {
    if (typeof flow.name !== 'string' || !flow.name) continue;
    const nodes = recordsOf(flow.nodes);
    const cfg = (nodes.find((n) => n.type === 'start')?.config ?? {}) as AnyRec;
    const leg = legOf(cfg.triggerType);
    const object = typeof cfg.objectName === 'string' && cfg.objectName ? cfg.objectName : undefined;
    const signature = flowActionSignature(nodes);
    if (!leg || !object || !signature) continue;
    const key = `${object}\u0000${signature}`;
    const entry = pairs.get(key) ?? { object };
    entry[leg] ??= flow.name;
    pairs.set(key, entry);
  }
  for (const { object, create, update } of pairs.values()) {
    if (!create || !update) continue;
    findings.push({
      severity: 'warning',
      where: `flow '${create}' · flow '${update}'`,
      message:
        `flows '${create}' (after create) and '${update}' (after update) both watch '${object}' and run the ` +
        `same steps: one rule written twice, and the copies drift the first time only one of them is edited.`,
      hint:
        `Merge them into one flow with config.triggerType 'record-after-write' and delete the other; on the ` +
        `create run \`previous\` is null, so write the condition to allow it.`,
      rule: FLOW_CREATE_UPDATE_PAIR,
    });
  }
}
