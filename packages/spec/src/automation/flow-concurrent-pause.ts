// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Two durable pauses on concurrent branches of one fan-out (#38838), and a
 * branch that parks the run taken before its siblings (#38875) — refused at
 * the flow parse, so `objectstack validate`, the metadata save and publish,
 * and `registerFlow` all refuse them before any run. A body already published
 * or stored is LOADED past both, with a finding (#39282,
 * `at-rest-tolerance.ts`): the doors that read a body at rest parse it with
 * `parseAtRest`, and every other parse stays strict.
 *
 * ## The limit
 *
 * A run parks at ONE place. When a node's unconditional out-edges are taken,
 * the engine runs their targets together (`traverseNext`, the unconditional
 * bucket under `Promise.all`). If two of those concurrent branches each reach
 * a node that parks the run, both nodes do their on-entry work — an approval
 * opens its request, a screen or wait arms itself — and both ask to suspend.
 * Only the first suspension is kept; the other is dropped without a word. An
 * approval request opened there stays `pending` with no suspension behind it:
 * its approver can decide it and the run never moves (or the decision lands on
 * the other branch's suspension and resumes the run from the wrong node).
 *
 * This is the limit #3267 ruled 禁 for a region body — a durable pause where
 * the run cannot park — met on the top-level graph: the region rule beside the
 * call site refuses the same four node types inside a `loop` / `parallel` /
 * `try_catch` body by TYPE; this refuses them on two concurrent branches of a
 * fan-out. The card's invariant is the bar: no `pending` approval request may
 * exist whose decision cannot resume its run. The engine is deliberately NOT
 * made to serialise the branches: that would make a parallel shape pause,
 * which the same ruling forbids.
 *
 * ## Measured shapes (`plugin-approvals`, real engine + approval service)
 *
 * Broken — refused here:
 *  - two approvals as the direct targets of one node's two unconditional edges;
 *  - an approval two hops down one branch, an approval on the other;
 *  - two synchronous branches that MERGE into one approval node (there is no
 *    join: the merge node runs once per arriving branch, so the approval opens
 *    twice);
 *  - an approval beside a `wait` or a `screen` (the run parks at the other
 *    node, and the approval's decision resumes it from there);
 *  - two edges carrying the same label out of an `approval`, to two approvals
 *    (the decision takes every edge with its label, together);
 *  - two branches each reaching an approval through an edge `condition`, both
 *    conditions holding;
 *  - a `decision` that declares `config.conditions` but no fallback edge (none
 *    labelled `default`, none `isDefault: true`), whose labelled branches reach
 *    two pausing nodes: when no condition matches, the executor picks the
 *    `default` label, no edge claims it, and `traverseNext` runs EVERY out-edge
 *    together (measured in review on the real engine and the built-in
 *    `decision` executor).
 *
 * Correct — not refused:
 *  - one pausing branch beside branches that run synchronously, ending or not,
 *    reconverging after the pause or not (the synchronous work completes in
 *    line and the run parks at the one pause);
 *  - an approval after a `parallel` region (the region joins before it);
 *  - an `approval`'s `approve` / `reject` edges, or the branches of a
 *    `decision` that has a fallback edge or a literal `true` catch-all
 *    condition, each to its own approval (one branch is taken);
 *  - a `fault` edge beside a success edge (the fault edge is taken only when
 *    the node fails, instead of its success edges).
 *
 * Not this rule's — never two pauses at once, but not every branch runs:
 *  - edge conditions on the fan-out node itself. They are evaluated one after
 *    another, never together, so two pauses never open; but when an earlier
 *    true branch pauses, a later true sibling never runs (measured);
 *  - an `isDefault` edge beside an unconditional one. `traverseNext` takes the
 *    default edge, awaited, before the unconditional bucket (measured in
 *    review): one pause at most, and a pausing default edge unwinds the
 *    traversal before its unconditional sibling starts.
 * Both are the sequential rule's, below.
 *
 * ## The sequential twin (#38875)
 *
 * `traverseNext` takes a node's out-edges in a fixed order within one
 * traversal: its conditioned edges one after another, in declaration order —
 * every one whose condition holds, except on a `decision` without
 * `mode: 'inclusive'`, which takes only the first; then, when no condition
 * held, its `isDefault` edges, one after another; then its unconditional
 * edges, together. Each is awaited before the next. A pause unwinds that whole
 * traversal, and a resumed run continues from the node that parked — never
 * back at the node — so every edge the node would have taken after a branch
 * that parks is silently never taken. No request is orphaned; a branch is
 * lost. Refused: an edge whose branch reaches a pausing node (the same "any
 * path" reading as above) when the same traversal would take another edge
 * after it — one refusal per traversal, anchored at the first such edge,
 * naming the edges it leaves untaken.
 *
 * Measured (`plugin-approvals`, real engine + approval service; the table is
 * in the PR), with every condition `true`:
 *  - lost, refused: two conditioned edges each to an approval; the first to an
 *    approval and the second synchronous; the pause two hops down the first
 *    branch; the same on a `decision` with `mode: 'inclusive'`; a conditioned
 *    branch that pauses beside an unconditional sibling, whichever is declared
 *    first, on any node, an exclusive `decision` included; an `isDefault`
 *    branch that pauses beside an unconditional sibling, or before a later
 *    `isDefault` edge; on a `decision` that declares `config.conditions`, a
 *    run matching none of them: with no edge labelled `default`, every
 *    `isDefault` edge is claimed whatever its label and taken in turn, so the
 *    first that parks drops the rest (measured in patch round 1), and with no
 *    claimant at all every out-edge is taken in this order;
 *  - kept, accepted: the LAST conditioned branch pauses (the earlier ones have
 *    run); an exclusive `decision` (one edge is taken); an `isDefault` edge
 *    beside conditioned ones (it runs only when none held); a `fault` edge;
 *    one `isDefault` edge, or the parking one claimed last.
 * Conditions are judged as if they may all hold, as above: two conditioned
 * edges whose conditions exclude each other are refused too, and the
 * prescription names the `decision` that makes the choice explicit.
 *
 * The same boundaries hold: a `subflow` / `map` whose child pauses drops the
 * later siblings at run time all the same (measured), and is not judged by
 * type here; a plugin-registered pausing type is invisible to a parse.
 *
 * ## What "concurrent" and "reaches" mean here — mirrored from the engine
 *
 * A node's CONCURRENT edges are its out-edges with no `condition`, not
 * `isDefault` and not `type: 'fault'` — exactly the edges `traverseNext` runs
 * under `Promise.all`. A node whose executor always picks a branch by label (an
 * `approval`, an `approval_revise`, a `decision` that declares
 * `config.conditions`) runs only the edges carrying the picked label, so its
 * concurrent edges are grouped by `label`; every other node's are one group.
 * One more group, for a `decision` that declares `config.conditions` and has
 * no out-edge labelled `default` nor marked `isDefault`: the executor picks
 * `default` when no condition matches, nothing claims it, and the engine then
 * runs EVERY unconditional out-edge together — so that whole set is a group,
 * and its refusal prescribes the fallback edge.
 *
 * EXHAUSTIVE decisions add no such group. A `decision` one of whose
 * `config.conditions` has the expression `true` — a string whose trimmed text
 * is exactly `true`, the CEL literal the executor evaluates it as
 * (`{ dialect: 'cel', source: expression }`) — always matches a condition, so
 * the no-match pick is unreachable: the run takes that branch, or an earlier
 * one that matched, or fails on an earlier condition that faulted, and never
 * opens two pauses (measured in review on the real engine). Only that literal
 * reads as exhaustive. Any other always-true expression (`1 == 1`, `(true)`,
 * `!false`, a set of conditions that together cover every record) would have
 * to be evaluated or proved, which the parse does not do, so it is still
 * refused, and the prescription still holds for it: mark one branch edge
 * `isDefault: true`. A non-string `expression` is not one either; it is
 * refused at `registerFlow` and `objectstack validate` on its own. A catch-all
 * whose label no edge carries runs every out-edge too, but that is the
 * door's `flow-branch-label-unmatched` refusal, not this one.
 *
 * A branch REACHES a pausing node along ANY path of the flow's edges from the
 * branch's target, conditions, defaults, faults and back-edges included — the
 * reading `save-notice-placement.ts` takes for the same reason: the parse
 * cannot evaluate a condition, so two branches each guarded by a condition are
 * judged as if both may hold. A branch that pauses is not walked past its first
 * pausing node; the same node reached by two branches counts for both.
 *
 * ## Boundaries, declared rather than discovered
 *
 *  - The population is the caller's ({@link FlowPauseReading}). The parse
 *    hands {@link FLOW_PAUSE_CAPABLE_NODE_TYPES}: the four types that park on
 *    EVERY execution. `subflow` and `map` pause only when the child flow they
 *    name does (a different record), and are ⛔ not judged by type here, by
 *    the same ruling the region rule keeps. The engine's arming gate (#38876)
 *    hands a predicate instead — those four, or a `subflow` / `map` whose
 *    child flow it holds can suspend — and so declines to arm a flow whose
 *    fan-out or earlier branch reaches such a call, over this same traversal
 *    model, never a copy of it; a child the engine does not hold yet is met
 *    at run time.
 *  - A plugin-registered pausing type is invisible to a parse (ADR-0018).
 *  - The top-level graph only: a region body may not hold a pausing node at
 *    all (the region rule), so a fan-out inside one cannot reach one.
 *  - Any OTHER label a node picks that no out-edge carries also runs every
 *    out-edge (the engine warns); that is not modelled here, because the
 *    metadata door already refuses both shapes it can come from: a `decision`
 *    condition label no edge carries (`flow-branch-label-unmatched`) and an
 *    approval without exact `approve` / `reject` edges
 *    (`flow-approval-decision-unrouted`).
 *
 * Reads the parsed top-level `nodes` / `edges` defensively: this runs inside
 * the `FlowSchema` parse, so a malformed member (no string `id`, an edge with
 * no string `source` / `target`) is skipped, never read through.
 */

import { APPROVAL_NODE_TYPE, APPROVAL_REVISE_NODE_TYPE } from './approval.zod';
import { FLOW_DECISION_DEFAULT_BRANCH_LABEL } from './flow-altitude';

/** A node as the pause readings see it: its `id`, `type` and `config`, read defensively from the parsed flow. */
export interface FlowPauseNodeView { readonly id: string; readonly type: string; readonly config?: unknown }

/**
 * Which nodes park the run, for {@link concurrentPauseRefusals} and
 * {@link sequentialPauseRefusals}: a list of node types, or a predicate over a
 * node. The flow parse hands {@link FLOW_PAUSE_CAPABLE_NODE_TYPES}; the
 * engine's arming gate hands "one of those types, or a `subflow` / `map` whose
 * child flow can suspend", which only it can answer (#38876). One traversal
 * model, judged over either population.
 */
export type FlowPauseReading = readonly string[] | ((node: FlowPauseNodeView) => boolean);

/** An out-edge a refusal names: its `id` when it has one, its `source` and its `target`. */
export interface FlowPauseEdgeRef { readonly id?: string; readonly source: string; readonly target: string }

/**
 * One refusal, anchored on the edge that opens a further pausing branch
 * (`concurrent`, `decision_without_fallback`) or on the first branch that
 * parks before later edges of its traversal (`sequential`). `path` and
 * `message` are the parse issue. The other fields carry the facts a caller
 * needs to compose its own sentence (the engine's arming gate): which reading
 * and which group refused, the node, the branches and what each reaches, and
 * the edges left untaken. They are not the message: its prescription is
 * derived from `shape` and the node, never stored here.
 */
export interface ConcurrentPauseRefusal {
  readonly path: ReadonlyArray<string | number>;
  readonly message: string;
  /**
   * Which reading and group refused: `concurrent`, two pausing branches among a
   * node's out-edges that run together; `decision_without_fallback`, the same
   * reading over a `decision` that declares `config.conditions` and no fallback
   * edge, whose branches run together only on a run matching none of them
   * (its fix keeps the routing: mark one branch edge `isDefault: true`);
   * `sequential`, a branch that parks before later edges of its traversal.
   */
  readonly shape: 'concurrent' | 'decision_without_fallback' | 'sequential';
  /** The node whose out-edges are read. */
  readonly nodeId: string;
  /** Each branch that reaches a pausing node: the edge it leaves `nodeId` by, and the pausing nodes it reaches. */
  readonly branches: ReadonlyArray<{ readonly edge: FlowPauseEdgeRef; readonly pauses: readonly FlowPauseNodeView[] }>;
  /** `sequential` only: the edges of the same traversal that are never taken after that branch parks. */
  readonly untaken?: readonly FlowPauseEdgeRef[];
}

type NodeView = FlowPauseNodeView;
interface EdgeView {
  readonly index: number;
  readonly id?: string;
  readonly source: string;
  readonly target: string;
  readonly label?: string;
  readonly condition?: unknown;
  readonly isDefault?: unknown;
  readonly type?: unknown;
}

function nodeView(node: unknown): NodeView | undefined {
  if (node === null || typeof node !== 'object') return undefined;
  const { id, type, config } = node as { id?: unknown; type?: unknown; config?: unknown };
  return typeof id === 'string' && typeof type === 'string' ? { id, type, config } : undefined;
}

function edgeView(edge: unknown, index: number): EdgeView | undefined {
  if (edge === null || typeof edge !== 'object') return undefined;
  const e = edge as Record<string, unknown>;
  if (typeof e.source !== 'string' || typeof e.target !== 'string') return undefined;
  return {
    index,
    source: e.source,
    target: e.target,
    ...(typeof e.id === 'string' ? { id: e.id } : {}),
    ...(typeof e.label === 'string' ? { label: e.label } : {}),
    condition: e.condition,
    isDefault: e.isDefault,
    type: e.type,
  };
}

/** True for a node whose executor always resumes or continues down ONE label. */
function picksBranchByLabel(node: NodeView): boolean {
  if (node.type === APPROVAL_NODE_TYPE || node.type === APPROVAL_REVISE_NODE_TYPE) return true;
  if (node.type !== 'decision') return false;
  const conditions = (node.config as { conditions?: unknown } | undefined)?.conditions;
  return Array.isArray(conditions) && conditions.length > 0;
}

/** One set of a node's out-edges the engine runs together; `unclaimedDefault` marks the decision fallback group. */
interface ConcurrentGroup { readonly edges: EdgeView[]; readonly unclaimedDefault?: true }

/**
 * True for a `decision` that picks a branch by label (it declares
 * `config.conditions`) and has no out-edge to claim its no-match pick: none
 * labelled `default`, none marked `isDefault`. `traverseNext` then considers
 * every out-edge for a run that matches no condition. False for an exhaustive
 * decision, one of whose conditions is the literal `true` (header): it never
 * makes the no-match pick.
 */
function decisionDefaultUnclaimed(node: NodeView, outEdges: readonly EdgeView[]): boolean {
  if (node.type !== 'decision' || !picksBranchByLabel(node)) return false;
  if (hasLiteralTrueCondition(node)) return false;
  return !outEdges.some((e) => e.type !== 'fault' && (e.label === FLOW_DECISION_DEFAULT_BRANCH_LABEL || e.isDefault === true));
}

/** True when one of the decision's `config.conditions` is the literal CEL `true` (trimmed string), so a condition always matches. */
function hasLiteralTrueCondition(node: NodeView): boolean {
  const conditions = (node.config as { conditions?: unknown } | undefined)?.conditions;
  if (!Array.isArray(conditions)) return false;
  return conditions.some((c) => {
    const expression = (c as { expression?: unknown } | null)?.expression;
    return typeof expression === 'string' && expression.trim() === 'true';
  });
}

/** The groups of `node`'s out-edges the engine runs together, as `traverseNext` buckets them. */
function concurrentGroups(node: NodeView, outEdges: readonly EdgeView[]): ConcurrentGroup[] {
  const unconditional = outEdges.filter((e) => e.type !== 'fault' && !e.condition && e.isDefault !== true);
  if (!picksBranchByLabel(node)) return [{ edges: unconditional }];
  const byLabel = new Map<string | undefined, EdgeView[]>();
  for (const edge of unconditional) {
    const group = byLabel.get(edge.label);
    if (group) group.push(edge);
    else byLabel.set(edge.label, [edge]);
  }
  const groups: ConcurrentGroup[] = [...byLabel.values()].map((edges) => ({ edges }));
  // A no-match run claims nothing, so every unconditional out-edge runs together.
  if (decisionDefaultUnclaimed(node, outEdges)) groups.push({ edges: unconditional, unclaimedDefault: true });
  return groups;
}

const edgeRef = (edge: EdgeView): FlowPauseEdgeRef =>
  ({ ...(edge.id !== undefined ? { id: edge.id } : {}), source: edge.source, target: edge.target });

/** `pauses` as a predicate over a node, the one form the walk reads. */
function pausePredicate(pauses: FlowPauseReading): (node: NodeView) => boolean {
  if (typeof pauses === 'function') return pauses;
  return (node) => pauses.includes(node.type);
}

const named = (edge: EdgeView): string =>
  edge.id !== undefined ? `\`${edge.id}\` (\`${edge.source}\` → \`${edge.target}\`)` : `\`${edge.source}\` → \`${edge.target}\``;

/** The top-level graph as the rules read it: nodes by id, out-edges by source, and the pause walk. */
interface PauseGraph {
  readonly nodes: readonly NodeView[];
  readonly outEdges: ReadonlyMap<string, EdgeView[]>;
  /** The pausing nodes a branch entered at `target` may reach, each walk stopping at its first. */
  readonly pausesFrom: (target: string) => NodeView[];
}

/** `flow`'s top-level graph, or `undefined` when no node of it pauses by `isPause` (nothing to judge). */
function pauseGraph(flow: { nodes?: unknown; edges?: unknown }, isPause: (node: NodeView) => boolean): PauseGraph | undefined {
  const nodes = (Array.isArray(flow.nodes) ? flow.nodes : []).map(nodeView).filter((n) => n !== undefined);
  if (!nodes.some(isPause)) return undefined;
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const outEdges = new Map<string, EdgeView[]>();
  (Array.isArray(flow.edges) ? flow.edges : []).forEach((raw, index) => {
    const edge = edgeView(raw, index);
    if (!edge) return;
    const list = outEdges.get(edge.source);
    if (list) list.push(edge);
    else outEdges.set(edge.source, [edge]);
  });

  const pausesFrom = (target: string): NodeView[] => {
    const found: NodeView[] = [];
    const seen = new Set<string>();
    const stack = [target];
    while (stack.length > 0) {
      const id = stack.pop() as string;
      if (seen.has(id)) continue;
      seen.add(id);
      const node = byId.get(id);
      if (!node) continue;
      if (isPause(node)) {
        found.push(node);
        continue;
      }
      for (const edge of outEdges.get(id) ?? []) stack.push(edge.target);
    }
    return found;
  };
  return { nodes, outEdges, pausesFrom };
}

/**
 * Every fan-out of `flow`'s top-level graph whose concurrent edges lead two or
 * more branches to a node that pauses by `pauses` (a type list or a predicate,
 * {@link FlowPauseReading}), one refusal per fan-out group, anchored at the
 * second such branch's edge.
 */
export function concurrentPauseRefusals(
  flow: { nodes?: unknown; edges?: unknown },
  pauses: FlowPauseReading,
): ConcurrentPauseRefusal[] {
  const out: ConcurrentPauseRefusal[] = [];
  const graph = pauseGraph(flow, pausePredicate(pauses));
  if (!graph) return out;
  const { nodes, outEdges, pausesFrom } = graph;

  for (const node of nodes) {
    for (const { edges: group, unclaimedDefault } of concurrentGroups(node, outEdges.get(node.id) ?? [])) {
      if (group.length < 2) continue;
      const pausing = group
        .map((edge) => ({ edge, pauses: pausesFrom(edge.target) }))
        .filter((branch) => branch.pauses.length > 0);
      if (pausing.length < 2) continue;
      const branches = pausing
        .map(({ edge, pauses: reached }) =>
          `edge ${named(edge)} reaches ${reached.map((p) => `\`${p.id}\` (\`${p.type}\`)`).join(', ')}`)
        .join('; ');
      const structured = {
        shape: unclaimedDefault ? 'decision_without_fallback' as const : 'concurrent' as const,
        nodeId: node.id,
        branches: pausing.map(({ edge, pauses: reached }) => ({ edge: edgeRef(edge), pauses: reached })),
      };
      if (unclaimedDefault) {
        out.push({
          ...structured,
          path: ['edges', pausing[1].edge.index],
          message:
            `Decision \`${node.id}\` declares \`config.conditions\` but no fallback edge — none of its out-edges is `
            + `labelled \`${FLOW_DECISION_DEFAULT_BRANCH_LABEL}\` or marked \`isDefault: true\` — and its branches reach `
            + `nodes that park the run: ${branches}. When a run matches none of the conditions, the decision picks the `
            + `\`${FLOW_DECISION_DEFAULT_BRANCH_LABEL}\` branch, no edge claims it, and the engine runs EVERY out-edge `
            + 'together; a run parks at one place only, so the pause on the other branch is left with nothing to '
            + 'resume — an approval request opened there stays pending, and deciding it never moves the run. Mark '
            + `the fallback edge \`isDefault: true\` (or label it \`${FLOW_DECISION_DEFAULT_BRANCH_LABEL}\`), so a run `
            + 'that matches no condition takes exactly one branch; marking one existing branch edge '
            + '`isDefault: true` is enough. Conditions that cover every record are refused all the same unless one '
            + 'of them is the literal `true`, because the flow cannot be checked for which records they cover.',
        });
        continue;
      }
      out.push({
        ...structured,
        path: ['edges', pausing[1].edge.index],
        message:
          `Node \`${node.id}\` fans out to concurrent branches that each reach a node that parks the run — `
          + `${branches}. The engine runs a node's unconditional out-edges together, and a run parks at one `
          + 'place only: the first branch to pause holds the run, and the pause on the other branch is left '
          + 'with nothing to resume — an approval request opened there stays pending, and deciding it never '
          + 'moves the run. Chain the pausing steps one after another on a single branch; to have several '
          + 'people approve at once, use one `approval` step with several approver groups (`behavior: '
          + "'unanimous'`); where only one of the branches should run, route them through one `decision` whose "
          + 'fallback edge is marked `isDefault: true`, so exactly one is taken. A `condition` further down a '
          + 'branch does not exempt it, because the flow cannot be checked for which conditions may hold '
          + 'together; and a `parallel` region is no way out either, because a region body cannot pause.',
      });
    }
  }
  return out;
}

/**
 * The out-edge sets of `node` that one traversal may take, as `traverseNext`
 * narrows them: every non-fault out-edge of a node that does not pick a branch
 * by label; for one that does, the edges carrying each label, plus — for a
 * `decision` that declares `config.conditions`, on a run matching none of them
 * (unreachable when one is the literal `true`) — what claims its `default`
 * pick: the edges labelled `default` (a label pass already), else EVERY
 * `isDefault` out-edge whatever its label (`traverseNext`'s own fallback
 * claim), else nothing, and then the whole set. The same reading
 * {@link concurrentGroups} takes, over every edge rather than the
 * unconditional ones alone.
 */
function traversalPasses(node: NodeView, outEdges: readonly EdgeView[]): EdgeView[][] {
  const taken = outEdges.filter((e) => e.type !== 'fault');
  if (!picksBranchByLabel(node)) return [taken];
  const byLabel = new Map<string | undefined, EdgeView[]>();
  for (const edge of taken) {
    const pass = byLabel.get(edge.label);
    if (pass) pass.push(edge);
    else byLabel.set(edge.label, [edge]);
  }
  const passes = [...byLabel.values()];
  if (decisionDefaultUnclaimed(node, outEdges)) passes.push(taken);
  else if (
    node.type === 'decision'
    && !hasLiteralTrueCondition(node)
    && !taken.some((e) => e.label === FLOW_DECISION_DEFAULT_BRANCH_LABEL)
  ) {
    // No edge is labelled `default`, so the no-match pick claims every `isDefault` edge, and awaits them in turn.
    passes.push(taken.filter((e) => e.isDefault === true));
  }
  return passes;
}

/** True for a `decision` that takes only the first out-edge whose condition holds (no `mode: 'inclusive'`). */
function takesFirstConditionOnly(node: NodeView): boolean {
  return node.type === 'decision' && (node.config as { mode?: unknown } | undefined)?.mode !== 'inclusive';
}

/**
 * Each edge of one pass that the engine AWAITS before others of the same pass,
 * with the edges that run only after it is done: a conditioned edge before the
 * later conditioned ones (not on a first-match `decision`, which takes one)
 * and before every unconditional edge; an `isDefault` edge before the later
 * default edges and every unconditional edge. Conditioned and default edges
 * never run in one pass together — a default edge runs only when no condition
 * held — and the unconditional edges run last, together.
 */
function awaitedBefore(node: NodeView, pass: readonly EdgeView[]): Array<{ edge: EdgeView; after: EdgeView[] }> {
  const conditioned = pass.filter((e) => Boolean(e.condition));
  const defaults = pass.filter((e) => !e.condition && e.isDefault === true);
  const unconditional = pass.filter((e) => !e.condition && e.isDefault !== true);
  const firstOnly = takesFirstConditionOnly(node);
  return [
    ...conditioned.map((edge, i) => ({ edge, after: [...(firstOnly ? [] : conditioned.slice(i + 1)), ...unconditional] })),
    ...defaults.map((edge, i) => ({ edge, after: [...defaults.slice(i + 1), ...unconditional] })),
  ];
}

/**
 * Every node of `flow`'s top-level graph that takes an out-edge reaching a
 * node that pauses by `pauses` (a type list or a predicate,
 * {@link FlowPauseReading}) BEFORE other out-edges of the same traversal,
 * which then never run (#38875). One refusal per traversal pass, anchored at
 * the first such edge, naming the edges it leaves untaken.
 */
export function sequentialPauseRefusals(
  flow: { nodes?: unknown; edges?: unknown },
  pauses: FlowPauseReading,
): ConcurrentPauseRefusal[] {
  const out: ConcurrentPauseRefusal[] = [];
  const graph = pauseGraph(flow, pausePredicate(pauses));
  if (!graph) return out;
  const { nodes, outEdges, pausesFrom } = graph;

  for (const node of nodes) {
    const anchored = new Set<number>();
    for (const pass of traversalPasses(node, outEdges.get(node.id) ?? [])) {
      for (const { edge, after } of awaitedBefore(node, pass)) {
        if (after.length === 0) continue;
        const reached = pausesFrom(edge.target);
        if (reached.length === 0) continue;
        // The first pausing edge of the pass leaves every edge after it untaken; one refusal says so.
        if (anchored.has(edge.index)) break;
        anchored.add(edge.index);
        const inclusive = node.type === 'decision' && !takesFirstConditionOnly(node);
        out.push({
          shape: 'sequential',
          nodeId: node.id,
          branches: [{ edge: edgeRef(edge), pauses: reached }],
          untaken: after.map(edgeRef),
          path: ['edges', edge.index],
          message:
            `Node \`${node.id}\` takes edge ${named(edge)} before ${after.map(named).join(', ')}, and that edge's `
            + `branch reaches ${reached.map((p) => `\`${p.id}\` (\`${p.type}\`)`).join(', ')}, a node that parks the `
            + 'run. The engine takes a node\'s conditioned out-edges one after another in the order they are '
            + 'declared, then its `isDefault` edge when no condition held, then its unconditional edges together; '
            + `when the run parks inside an earlier branch it later resumes from the node it parked at, never back at `
            + `\`${node.id}\`, so the edges after that branch are never taken and nothing reports it. Make the `
            + 'branch that parks the last one the node takes (declare its edge after its conditioned siblings, with '
            + 'no unconditional sibling beside it), or chain the steps onto one branch so the work after the pause '
            + 'runs on resume; '
            + (inclusive
              ? "where only one of the branches should run, delete `mode: 'inclusive'`, so the decision takes only "
                + 'the first edge whose condition holds. '
              : node.type === 'decision'
                ? 'where a sibling is the otherwise-branch, mark it `isDefault: true` instead of leaving it '
                  + 'unconditional, and keep one `isDefault` edge per node — this `decision` already takes only the '
                  + 'first edge whose condition holds. '
                : 'where only one of the branches should run, route them through a `decision`, which takes only the '
                  + 'first edge whose condition holds. ')
            + 'A `condition` on the edges does not exempt them, because the flow cannot be checked for which '
            + 'conditions may hold together.',
        });
        break;
      }
    }
  }
  return out;
}
