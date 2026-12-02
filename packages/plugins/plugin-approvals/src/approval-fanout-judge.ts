// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { APPROVAL_BRANCH_LABELS } from '@objectstack/spec/automation';

/**
 * [ADR-0162 Execution item 8; #38988 item 3, maintainer ruling 7329430078]
 * The fan-out-aware judge: whether a run that ended without reaching its end
 * left a branch open from which a step of its approval could still follow.
 *
 * The engine runs a node's unconditional out-edges together (`Promise.all`),
 * and when one branch fails, or reaches an `end` that refuses, the run ends
 * while the other branches go on. The ruling: for an approval flow that fans
 * out where one branch fails, the result is abandoned, never approved. When
 * the run ends, any approval step on another branch that has not finished
 * counts as not done, so the approval ended between two steps.
 *
 * The judge reads the facts the platform records, and where a fact is not
 * recorded it reads the branch as open (the put-back, which ADR-0162 D5
 * tolerates as a resubmission), never as nothing open. "Logged" below means a
 * top-level step the run logged by its end; a `skipped` step records a gate
 * that did not open in front of a node, never the node running.
 *
 * **What follows a visit of a node** (logged as a success), edge by edge,
 * `fault` edges aside (they are taken instead of these, on a failure):
 *
 *  - **The label it took.** Where the platform recorded it, the edges it
 *    claims are the only ones the engine walked ({@link FanOutInput.takenLabel}:
 *    an approval step's label is its request's decision, read exactly). A
 *    label no edge carries makes the engine walk every edge. Where the node
 *    routes by a decision that is recorded as not made, every edge is read.
 *  - **Conditional and default edges.** The engine logs a `skipped` step for
 *    each it passed over, and a step for the target it ran once that target
 *    completes. So a target with either after the visit is decided; one with
 *    neither is undecided or still running, and is followed as open.
 *  - **Edges that run together** (no `condition`, not `isDefault`), grouped
 *    by `label`; the edges with no label form one group of their own. With
 *    the label recorded, or with one unlabelled group alone, that is the
 *    group. A node that chooses no label runs every group, labelled or not:
 *    the engine narrows to a label only where the node chose one, and only an
 *    approval step or a `decision` that declares `conditions` does (any other
 *    node, a custom one included, is read as choosing none, which errs toward
 *    open). On a node that chooses one, with no label recorded, a group is
 *    read as taken on a target that no other group of the node names, logged
 *    after the visit, where no other node with an edge into that target (nor
 *    another visit of this one) was logged before it: then only this visit
 *    can have run it. A target another logged route could have reached, a
 *    sibling branch running the same node, is no evidence. Where no group is
 *    shown so, every group is read (not recorded, so open).
 *
 * **A fan-out** is a visit whose edges that run together, as read above,
 * number two or more. Each of its branches is read to its frontier: a target
 * logged after the visit as a success is followed on through what follows
 * it, as above; the first node on the branch the run had not logged by its
 * end is the frontier, and the branch is open there. A branch that logged a
 * failure ended there.
 *
 * **Read off the log**, too: a step the run logged at the top level after its
 * end is a branch that was open at it ({@link FanOutInput.late}). This half
 * also answers where the flow's body cannot be read, but only for a branch
 * that has logged a step since the end: a branch that has logged nothing is
 * seen through the body alone. So where the body cannot be read
 * ({@link flowBodyReadable}) and this half finds nothing, the caller cannot
 * tell whether a branch was open, and must not read it as nothing open.
 *
 * An open branch counts where its frontier node stands between two steps
 * ({@link FanOutInput.standsBetween}, the set the approval was stamped with):
 * a step can still follow it. The read is over the top level of the run, as
 * the routed-failure reading is: a region's branches are the region's.
 *
 * Where it still infers: the label of a `decision` that declares
 * `conditions`, and of an approval step with no request row (an empty slate
 * it approved of itself), is read off which targets the run logged, as
 * above; on a node that chose a label the judge could not read, its
 * conditional and default edges are all read as undecided, though the
 * engine walked only the edges of the label it chose and logged no
 * `skipped` step for the rest (toward open); the flow body is the one the
 * engine holds under the run's key now, and a body changed since the run
 * was started may name other edges (the stamped set is what the judge
 * counts by either way).
 *
 * Pure: the caller hands it the run's steps, which of them were logged after
 * the run's end, the body, the stamped set and the labels it recorded.
 */

/** One step of a run's log, as the judge reads it. */
export interface FanOutStep {
  readonly nodeId?: unknown;
  readonly nodeType?: unknown;
  readonly status?: unknown;
  readonly parentNodeId?: unknown;
  /** When the step was logged, read by the caller's {@link FanOutInput.late}. */
  readonly completedAt?: unknown;
}

/** One edge of a flow body, as the judge reads it. */
export interface FanOutEdge {
  readonly source?: unknown;
  readonly target?: unknown;
  readonly type?: unknown;
  readonly condition?: unknown;
  readonly isDefault?: unknown;
  readonly label?: unknown;
}

/** What {@link openBranchAtEnd} reads. */
export interface FanOutInput {
  /** The run's step log, in the order logged. */
  readonly steps: readonly FanOutStep[];
  /** Whether a step was logged after the run had ended (the plugin's `loggedAfterEnd`). */
  readonly late: (step: FanOutStep) => boolean;
  /** The flow body the run ran, where it can be read. */
  readonly body: { readonly edges?: unknown; readonly nodes?: unknown } | null | undefined;
  /** Whether a node of the run's flow stands between two steps of the approval. */
  readonly standsBetween: (nodeId: string) => boolean;
  /**
   * The label the visit `step` took, where the platform recorded it: a label;
   * `null` where the node routes by a decision recorded as not made;
   * `undefined` where nothing is recorded ({@link approvalStepLabels}).
   */
  readonly takenLabel?: (step: FanOutStep) => string | null | undefined;
}

/** The group key of an edge with no label: such edges form one group of their own. */
const NO_LABEL = '\u0000';

/**
 * Whether a visit of a node logged as `step` can have chosen a label the
 * engine narrowed its out-edges to: an approval step, or a `decision` whose
 * body declares `conditions` (it answers one of their labels, or `default`).
 */
function choosesALabel(step: FanOutStep, node: unknown): boolean {
  if (step.nodeType === 'approval') return true;
  if (step.nodeType !== 'decision' || !node || typeof node !== 'object') return false;
  const conditions = (node as { config?: { conditions?: unknown } }).config?.conditions;
  return Array.isArray(conditions) && conditions.length > 0;
}

/**
 * Whether `body` names edges the judge can follow: where it does not, the
 * flow's body cannot be read, and {@link openBranchAtEnd} sees a branch only
 * once it has logged a step after the run's end.
 */
export function flowBodyReadable(body: FanOutInput['body']): boolean {
  return Array.isArray(body?.edges)
    && (body!.edges as FanOutEdge[]).some((e) => e?.type !== 'fault' && typeof e?.target === 'string' && e.target !== '');
}

/** The label of an edge, or {@link NO_LABEL}. */
function labelOf(edge: FanOutEdge): string {
  return typeof edge.label === 'string' && edge.label !== '' ? edge.label : NO_LABEL;
}

/**
 * The node of the first branch open at the run's end from which a step can
 * still follow, or `undefined` where there is none.
 */
export function openBranchAtEnd(input: FanOutInput): string | undefined {
  const { steps, late, body, standsBetween, takenLabel } = input;
  const topLevel = (s: FanOutStep | null | undefined): s is FanOutStep & { nodeId: string } =>
    !!s && !s.parentNodeId && typeof s.nodeId === 'string' && s.nodeId !== '';

  // Read off the log: a top-level step logged after the run's end.
  for (const s of steps) {
    if (topLevel(s) && late(s) && standsBetween(s.nodeId)) return s.nodeId;
  }

  if (!flowBodyReadable(body)) return undefined;
  const every = (body!.edges as FanOutEdge[]).filter((e) => !!e && typeof e.target === 'string' && e.target !== '');
  const edges = every.filter((e) => e.type !== 'fault');
  const nodes = Array.isArray(body?.nodes) ? (body!.nodes as Array<{ id?: unknown }>) : [];
  const nodeOf = (id: string) => nodes.find((n) => !!n && n.id === id);
  /** The node each step logged by the run's end stands for, or `undefined` (late or nested). */
  const inRun = steps.map((s) => (topLevel(s) && !late(s) ? s.nodeId : undefined));
  /** The first step logged after `visit` for `node`: any status, or (`ran`) not `skipped`. */
  const after = (node: string, visit: number, ran: boolean): number => {
    for (let k = visit + 1; k < inRun.length; k++) {
      if (inRun[k] === node && (!ran || steps[k].status !== 'skipped')) return k;
    }
    return -1;
  };

  /**
   * Whether the step at `k` for `target` can only have come from the visit at
   * `visit`: no other top-level step logged before it ran a node with an edge
   * (of any kind, `fault` included) into `target`.
   */
  const onlyFrom = (target: string, visit: number, k: number): boolean => {
    const into = new Set(every.filter((e) => e.target === target).map((e) => e.source));
    for (let j = 0; j < k; j++) {
      if (j !== visit && topLevel(steps[j]) && steps[j].status !== 'skipped' && into.has(steps[j].nodeId)) return false;
    }
    return true;
  };

  /** What follows the visit of `node` at `visit` (see the module docblock). */
  const following = (node: string, visit: number): { together: string[]; sequential: string[] } => {
    let out = edges.filter((e) => e.source === node);
    const label = takenLabel?.(steps[visit]);
    const recorded = typeof label === 'string' && out.some((e) => e.label === label);
    if (recorded) out = out.filter((e) => e.label === label);
    const sequential = out
      .filter((e) => !!e.condition || e.isDefault === true)
      .map((e) => e.target as string)
      .filter((t) => { const k = after(t, visit, false); return k < 0 || steps[k].status !== 'skipped'; });
    const groups = new Map<string, string[]>();
    for (const e of out) {
      if (e.condition || e.isDefault === true) continue;
      groups.set(labelOf(e), [...(groups.get(labelOf(e)) ?? []), e.target as string]);
    }
    const all = [...groups.values()];
    let taken = all;
    if (!recorded && label !== null && typeof label !== 'string' && !(groups.size === 1 && groups.has(NO_LABEL))
      && choosesALabel(steps[visit], nodeOf(node))) {
      const owners = new Map<string, number>();
      for (const targets of all) for (const t of new Set(targets)) owners.set(t, (owners.get(t) ?? 0) + 1);
      const shown = all.filter((targets) => targets.some((t) => {
        if (owners.get(t) !== 1) return false;
        const k = after(t, visit, true);
        return k >= 0 && onlyFrom(t, visit, k);
      }));
      if (shown.length > 0) taken = shown;
    }
    return { together: [...new Set(taken.flat())], sequential };
  };

  /** The frontier of the branch that starts at `target` after the visit at `visit`, where it is open. */
  const seen = new Set<number>();
  const frontierOf = (target: string, visit: number): string | undefined => {
    const k = after(target, visit, true);
    if (k < 0) return standsBetween(target) ? target : undefined;
    if (steps[k].status !== 'success' || seen.has(k)) return undefined;
    seen.add(k);
    const next = following(target, k);
    for (const t of [...next.together, ...next.sequential]) {
      const open = frontierOf(t, k);
      if (open !== undefined) return open;
    }
    return undefined;
  };

  for (let i = 0; i < inRun.length; i++) {
    const source = inRun[i];
    if (source === undefined || steps[i].status !== 'success') continue;
    const { together } = following(source, i);
    if (together.length < 2) continue;
    for (const target of together) {
      const open = frontierOf(target, i);
      if (open !== undefined) return open;
    }
  }
  return undefined;
}

/** The instant of an ISO date, or `NaN`. */
function instantOf(v: unknown): number {
  return v == null || v === '' ? NaN : new Date(v as string).getTime();
}

/** The label an approval step's request status says its decision took, or `null` for one not decided. */
const LABEL_OF_REQUEST_STATUS: Readonly<Record<string, string>> = {
  approved: APPROVAL_BRANCH_LABELS.approve,
  rejected: APPROVAL_BRANCH_LABELS.reject,
  returned: APPROVAL_BRANCH_LABELS.revise,
};

/**
 * {@link FanOutInput.takenLabel} for the approval steps of the run `runId`,
 * read off the approval's requests: a visit of an `approval` node took the
 * label of the decision on the request its visit opened, the request of that
 * run and node opened last by the time the step was logged (a visit logs its
 * step as it pauses, once its request is written). A request not decided
 * (pending, recalled, cancelled) is `null`, and so is a visit with requests
 * of its node none of which opened by then. A visit of a node with no request
 * row (an empty slate the step approved of itself), and any node that is not
 * an approval step, is `undefined`: nothing recorded.
 */
export function approvalStepLabels(
  requests: ReadonlyArray<{ flow_run_id?: unknown; flow_node_id?: unknown; status?: unknown; created_at?: unknown }>,
  runId: string,
): (step: FanOutStep) => string | null | undefined {
  return (step) => {
    if (step?.nodeType !== 'approval' || typeof step.nodeId !== 'string') return undefined;
    const mine = requests.filter((r) => r?.flow_run_id != null && String(r.flow_run_id) === runId && r.flow_node_id === step.nodeId);
    if (mine.length === 0) return undefined;
    const at = instantOf(step.completedAt);
    let opened: (typeof mine)[number] | undefined;
    for (const r of mine) {
      const created = instantOf(r.created_at);
      if (Number.isFinite(at) && !(created <= at)) continue;
      if (!opened || instantOf(opened.created_at) < created) opened = r;
    }
    if (!opened) return null;
    return LABEL_OF_REQUEST_STATUS[String(opened.status)] ?? null;
  };
}

/**
 * The flow body the engine holds under a run's key (`flowName` on its row, a
 * slot key where two packages hold the name), or `null` where none can be
 * read: the body filed under the key, else the body served under the name.
 * Never throws.
 */
export async function runFlowBody(
  automation: {
    getRunFlow?(run: { flowName: string }): unknown;
    getFlow?(name: string): Promise<unknown>;
  } | null | undefined,
  flowName: string | undefined,
): Promise<{ edges?: unknown } | null> {
  if (!automation || !flowName) return null;
  try {
    const byKey = typeof automation.getRunFlow === 'function' ? automation.getRunFlow({ flowName }) : null;
    const body = byKey ?? (typeof automation.getFlow === 'function' ? await automation.getFlow(flowName) : null);
    return body && typeof body === 'object' ? body as { edges?: unknown } : null;
  } catch {
    return null;
  }
}

/** Why an approval whose run ended with a branch open ended between two steps. */
export function openBranchWhy(runId: string, status: string, node: string): string {
  return `its run '${runId}' ended ${status} while its branch at node '${node}', from which a step can still follow, had not finished, between two steps.`;
}
