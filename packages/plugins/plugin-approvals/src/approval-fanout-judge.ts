// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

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
 * A branch is open at the run's end where the run's log by its end says so:
 *
 *  - **Read off the flow.** A node the run logged at the top level as a
 *    success, by its end, whose out-edges taken together (no `condition`,
 *    not `isDefault`, not `fault`, one `label`) number two or more, and of
 *    which at least one target was logged after it by the run's end: that
 *    group was taken. Each target of the group the run logged nothing for
 *    after the node, by its end, is an open branch. A node that routes by
 *    its decision (an approval's `approve` and `reject`) takes one label's
 *    edges, so a label the run did not take is no open branch; edges of
 *    different labels are never read as taken together, which can only miss
 *    a fan-out the engine ran, never invent one.
 *  - **Read off the log.** A step the run logged at the top level after its
 *    end is a branch that was open at it ({@link FanOutInput.late}). This
 *    half also answers where the flow's body cannot be read.
 *
 * An open branch counts where its node stands between two steps
 * ({@link FanOutInput.standsBetween}, the set the approval was stamped with):
 * a step can still follow it. The read is over the top level of the run, as
 * the routed-failure reading is: a region's branches are the region's.
 *
 * The flow body is the one the engine holds under the run's key now. A body
 * changed since the run was started may name other edges; the set the
 * approval was stamped with is the one the judge counts by either way.
 *
 * Pure: the caller hands it the run's steps, which of them were logged after
 * the run's end, the body and the stamped set.
 */

/** One step of a run's log, as the judge reads it. */
export interface FanOutStep {
  readonly nodeId?: unknown;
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
  readonly body: { readonly edges?: unknown } | null | undefined;
  /** Whether a node of the run's flow stands between two steps of the approval. */
  readonly standsBetween: (nodeId: string) => boolean;
}

/** A label value for grouping: an edge with no label is its own group key. */
const NO_LABEL = '\u0000';

/** Whether `edge` is one the engine runs together with its siblings. */
function runsTogether(edge: FanOutEdge): boolean {
  return edge.type !== 'fault' && !edge.condition && edge.isDefault !== true;
}

/**
 * The node of the first branch open at the run's end from which a step can
 * still follow, or `undefined` where there is none.
 */
export function openBranchAtEnd(input: FanOutInput): string | undefined {
  const { steps, late, body, standsBetween } = input;
  const topLevel = (s: FanOutStep | null | undefined): s is FanOutStep & { nodeId: string } =>
    !!s && !s.parentNodeId && typeof s.nodeId === 'string' && s.nodeId !== '';

  // Read off the log: a top-level step logged after the run's end.
  for (const s of steps) {
    if (topLevel(s) && late(s) && standsBetween(s.nodeId)) return s.nodeId;
  }

  // Read off the flow: a group of out-edges taken together, one target of
  // which was logged after the node by the run's end and another not.
  const edges = Array.isArray(body?.edges) ? (body!.edges as FanOutEdge[]) : [];
  if (edges.length === 0) return undefined;
  const inRun = steps.map((s) => (topLevel(s) && !late(s) ? s.nodeId : undefined));
  for (let i = 0; i < inRun.length; i++) {
    const source = inRun[i];
    if (source === undefined || steps[i].status !== 'success') continue;
    const groups = new Map<string, string[]>();
    for (const e of edges) {
      if (e.source !== source || typeof e.target !== 'string' || !runsTogether(e)) continue;
      const key = typeof e.label === 'string' && e.label !== '' ? e.label : NO_LABEL;
      groups.set(key, [...(groups.get(key) ?? []), e.target]);
    }
    const after = new Set(inRun.slice(i + 1).filter((n): n is string => n !== undefined));
    for (const targets of groups.values()) {
      if (targets.length < 2 || !targets.some((t) => after.has(t))) continue;
      const open = targets.find((t) => !after.has(t) && standsBetween(t));
      if (open !== undefined) return open;
    }
  }
  return undefined;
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
