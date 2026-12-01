// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Two durable pauses on concurrent branches of one fan-out — refused at the
 * flow parse, so `objectstack validate`, the metadata save and publish, and
 * `registerFlow` all refuse it before any run (#38838).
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
 *    conditions holding.
 *
 * Correct — not refused:
 *  - one pausing branch beside branches that run synchronously, ending or not,
 *    reconverging after the pause or not (the synchronous work completes in
 *    line and the run parks at the one pause);
 *  - an approval after a `parallel` region (the region joins before it);
 *  - an `approval`'s `approve` / `reject` edges, or a `decision`'s branches,
 *    each to its own approval (one branch is taken);
 *  - edge conditions on the fan-out node itself (they are evaluated one after
 *    another, never together).
 *
 * ## What "concurrent" and "reaches" mean here — mirrored from the engine
 *
 * A node's CONCURRENT edges are its out-edges with no `condition`, not
 * `isDefault` and not `type: 'fault'` — exactly the edges `traverseNext` runs
 * under `Promise.all`. A node whose executor always picks a branch by label (an
 * `approval`, an `approval_revise`, a `decision` that declares
 * `config.conditions`) runs only the edges carrying the picked label, so its
 * concurrent edges are grouped by `label`; every other node's are one group.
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
 *  - The population is the caller's {@link FLOW_PAUSE_CAPABLE_NODE_TYPES}: the
 *    four types that park on EVERY execution. `subflow` and `map` pause only
 *    when the child flow they name does (a different record), and are ⛔ not
 *    judged by type here, by the same ruling the region rule keeps; a fan-out
 *    to a `subflow` whose child pauses is met only at run time.
 *  - A plugin-registered pausing type is invisible to a parse (ADR-0018).
 *  - The top-level graph only: a region body may not hold a pausing node at
 *    all (the region rule), so a fan-out inside one cannot reach one.
 *  - A label-picking node whose picked label no out-edge carries runs every
 *    out-edge (the engine warns); that misauthoring is not modelled here.
 *
 * Reads the parsed top-level `nodes` / `edges` defensively: this runs inside
 * the `FlowSchema` parse, so a malformed member (no string `id`, an edge with
 * no string `source` / `target`) is skipped, never read through.
 */

import { APPROVAL_NODE_TYPE, APPROVAL_REVISE_NODE_TYPE } from './approval.zod';

/** One refusal, anchored on the edge that opens a further pausing branch. */
export interface ConcurrentPauseRefusal {
  readonly path: ReadonlyArray<string | number>;
  readonly message: string;
}

interface NodeView { readonly id: string; readonly type: string; readonly config?: unknown }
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

/** The groups of `node`'s out-edges the engine runs together, as `traverseNext` buckets them. */
function concurrentGroups(node: NodeView, outEdges: readonly EdgeView[]): EdgeView[][] {
  const unconditional = outEdges.filter((e) => e.type !== 'fault' && !e.condition && e.isDefault !== true);
  if (!picksBranchByLabel(node)) return [unconditional];
  const byLabel = new Map<string | undefined, EdgeView[]>();
  for (const edge of unconditional) {
    const group = byLabel.get(edge.label);
    if (group) group.push(edge);
    else byLabel.set(edge.label, [edge]);
  }
  return [...byLabel.values()];
}

const named = (edge: EdgeView): string =>
  edge.id !== undefined ? `\`${edge.id}\` (\`${edge.source}\` → \`${edge.target}\`)` : `\`${edge.source}\` → \`${edge.target}\``;

/**
 * Every fan-out of `flow`'s top-level graph whose concurrent edges lead two or
 * more branches to a node whose type is in `pauseCapableTypes`, one refusal per
 * fan-out group, anchored at the second such branch's edge.
 */
export function concurrentPauseRefusals(
  flow: { nodes?: unknown; edges?: unknown },
  pauseCapableTypes: readonly string[],
): ConcurrentPauseRefusal[] {
  const out: ConcurrentPauseRefusal[] = [];
  const nodes = (Array.isArray(flow.nodes) ? flow.nodes : []).map(nodeView).filter((n) => n !== undefined);
  if (!nodes.some((n) => pauseCapableTypes.includes(n.type))) return out;
  const byId = new Map(nodes.map((n) => [n.id, n] as const));
  const outEdges = new Map<string, EdgeView[]>();
  (Array.isArray(flow.edges) ? flow.edges : []).forEach((raw, index) => {
    const edge = edgeView(raw, index);
    if (!edge) return;
    const list = outEdges.get(edge.source);
    if (list) list.push(edge);
    else outEdges.set(edge.source, [edge]);
  });

  /** The pausing nodes a branch entered at `target` may reach, each walk stopping at its first. */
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
      if (pauseCapableTypes.includes(node.type)) {
        found.push(node);
        continue;
      }
      for (const edge of outEdges.get(id) ?? []) stack.push(edge.target);
    }
    return found;
  };

  for (const node of nodes) {
    for (const group of concurrentGroups(node, outEdges.get(node.id) ?? [])) {
      if (group.length < 2) continue;
      const pausing = group
        .map((edge) => ({ edge, pauses: pausesFrom(edge.target) }))
        .filter((branch) => branch.pauses.length > 0);
      if (pausing.length < 2) continue;
      const branches = pausing
        .map(({ edge, pauses }) =>
          `edge ${named(edge)} reaches ${pauses.map((p) => `\`${p.id}\` (\`${p.type}\`)`).join(', ')}`)
        .join('; ');
      out.push({
        path: ['edges', pausing[1].edge.index],
        message:
          `Node \`${node.id}\` fans out to concurrent branches that each reach a node that parks the run — `
          + `${branches}. The engine runs a node's unconditional out-edges together, and a run parks at one `
          + 'place only: the first branch to pause holds the run, and the pause on the other branch is left '
          + 'with nothing to resume — an approval request opened there stays pending, and deciding it never '
          + 'moves the run. Chain the pausing steps one after another on a single branch; to have several '
          + 'people approve at once, use one `approval` step with several approver groups (`behavior: '
          + "'unanimous'`); where only one of the branches should run, route them through one `decision` so "
          + 'exactly one is taken. A `condition` further down a branch does not exempt it, because the flow '
          + 'cannot be checked for which conditions may hold together; and a `parallel` region is no way out '
          + 'either, because a region body cannot pause.',
      });
    }
  }
  return out;
}
