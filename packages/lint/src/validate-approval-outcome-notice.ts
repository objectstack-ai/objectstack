// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An approval step leaves it to its flow to tell the submitter how the approval
 * ended (`outcomeNotice`, #45520), and no step the flow can go on to tells
 * anybody anything. The platform sends nothing for that outcome, so the
 * submitter never learns it. Nothing else says so: the flow is valid.
 *
 * Each step is judged once for each outcome its setting names: `flow` both,
 * `flow_on_approve` the approval, `flow_on_reject` the rejection. Every other
 * reading of the key (`platform`, no key, a value the contract does not
 * declare) leaves the outcome with the platform, as `flowTellsOutcome`
 * (`@objectstack/plugin-approvals`) reads it, and is not judged.
 *
 * ── When an outcome is reported ─────────────────────────────────────────────
 *
 * Two readings from the edge the decision takes, and both must hold:
 *
 *  1. No step that can tell people is reached: over every edge, a `fault` edge
 *     included, and past a later approval.
 *  2. The run can end without opening a further approval. A decision whose
 *     run opens another approval step ended a step and not the approval: the
 *     platform leaves the outcome to that later step
 *     (`ApprovalNotifier.notifyDecisionOutcome`), whose own setting then says
 *     who tells it. So in a chain of two the first step's `approve` is not
 *     reported and its `reject` is, unless the run can pass the second step by:
 *       - a gateway leads past it, or the one way on to it has a condition
 *         (`traverseNext` takes no edge then, and the run ends);
 *       - it approves by itself when it finds nobody (`onEmptyApprovers:
 *         'auto_approve'`): no request is opened, and the run goes on down its
 *         `approve` edge;
 *       - it is in a called flow that can itself be passed in one of these ways.
 *
 * Where it cannot be told whether the run passes a later approval by, nothing is
 * reported: several ways on that all carry a condition and no default (their
 * conditions may cover every case), a condition on a recall, which is no
 * outcome, an empty list a `map` step walks, and a step that approves by itself
 * where one of its approvers is named by user.
 *
 * ── What can tell people ────────────────────────────────────────────────────
 *
 * Every step but those of {@link SILENT_NODE_TYPES}: `notify`, and also a
 * `script`, an `http` request, a `connector_action` and every type a plugin
 * registers, because what they send is not in the flow. A `loop`, `parallel` or
 * `try_catch` counts for every step in its regions.
 *
 * A `subflow` or `map` step counts for the flow it calls: for every step of it
 * where this stack holds it, and as able to tell where it does not or where
 * the name is computed. The save door's snapshot holds the written flow alone,
 * so every call counts there.
 *
 * A flow that another one calls hands on to its caller when it ends. Where the
 * flow has no start of its own (a record change, a schedule, an API call), the
 * two readings go on in each caller this stack holds, behind the calling step.
 * A caller that is not in view cannot be read; the hint says what to do then.
 * One caller that tells is enough, and a flow that is called is read through its
 * callers alone, also where a person can start it by hand.
 *
 * ── Advisory ────────────────────────────────────────────────────────────────
 *
 * Who a `notify` step writes to is not judged, and neither is a flow that a
 * record write starts, so the rule warns and never refuses.
 */

import { APPROVAL_BRANCH_LABELS, APPROVAL_NODE_TYPE, APPROVAL_REVISE_NODE_TYPE, canonicalApproverType, resolveFlowTriggerKind } from '@objectstack/spec/automation';
import type { UserTextParams } from './finding-user-text.js';
import { flowDisplayLabel, flowNodeLabel, walkFlowNodes, type AnyRec } from './flow-walk.js';
import { packagesOf, recordsOf } from './object-graph.js';

/** The flow is to tell the submitter an outcome, and no step that could is reached from that edge. */
export const FLOW_APPROVAL_OUTCOME_UNTOLD = 'flow-approval-outcome-untold';

export interface ApprovalOutcomeNoticeFinding {
  /** Always `warning`: a person can be told in a way no flow shows. */
  severity: 'warning';
  rule: string;
  /** e.g. `flow "expense_approval" › node "Manager review"`. */
  where: string;
  /** e.g. `flows[0].nodes[1].config.outcomeNotice`. */
  path: string;
  message: string;
  hint: string;
  /** What the user sentence interpolates (`validate-approval-outcome-notice.user-text.ts`). */
  userTextParams: UserTextParams;
}

type Outcome = 'approve' | 'reject';
const OUTCOMES: readonly Outcome[] = ['approve', 'reject'];

/** The built-in steps that send nobody anything. Every other type counts as able to. */
const SILENT_NODE_TYPES: ReadonlySet<unknown> = new Set([
  'start', 'end', 'decision', 'assignment',
  'loop', 'parallel', 'try_catch',
  'get_record', 'create_record', 'update_record', 'delete_record',
  // `save_notice` answers the save that started the run, which is over by now.
  'screen', 'wait', 'save_notice',
  'parallel_gateway', 'join_gateway', 'boundary_event',
  APPROVAL_NODE_TYPE, APPROVAL_REVISE_NODE_TYPE,
]);
const CALL_NODE_TYPES: ReadonlySet<unknown> = new Set(['subflow', 'map']);
/** The steps that go down one of their out-edges, whichever carry a condition. */
const ONE_BRANCH_NODE_TYPES: ReadonlySet<unknown> = new Set(['decision', APPROVAL_REVISE_NODE_TYPE]);

const isRec = (v: unknown): v is AnyRec => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/** The step itself and every step in its regions. */
const withRegions = (node: AnyRec): AnyRec[] => walkFlowNodes({ nodes: [node] }, '', Number.POSITIVE_INFINITY).map((w) => w.node);

/** The flow a step calls, as written; `undefined` for a step that calls none. */
const calledName = (node: AnyRec): string | undefined =>
  (CALL_NODE_TYPES.has(node.type) ? (isRec(node.config) ? text(node.config.flowName) : undefined) ?? '' : undefined);

/** A flow's own graph, without its regions. */
interface Graph {
  nodes: ReadonlyMap<string, AnyRec>;
  outs: ReadonlyMap<string, readonly AnyRec[]>;
}

/** A step that calls a flow: the top-level step that is or holds it, in the calling flow. */
interface CallSite {
  flow: AnyRec;
  top: AnyRec;
  call: AnyRec;
}

/** The flows a rule run has in view, and the two readings of the module header. */
class FlowsInView {
  private readonly byName = new Map<string, AnyRec>();
  private readonly sites = new Map<string, CallSite[]>();
  private readonly graphs = new Map<AnyRec, Graph>();

  constructor(flows: readonly AnyRec[]) {
    for (const flow of flows) {
      const name = text(flow.name);
      if (name !== undefined && !this.byName.has(name)) this.byName.set(name, flow);
      for (const top of recordsOf(flow.nodes)) {
        for (const call of withRegions(top)) {
          const called = calledName(call);
          if (called) this.sites.set(called, [...(this.sites.get(called) ?? []), { flow, top, call }]);
        }
      }
    }
  }

  graphOf(flow: AnyRec): Graph {
    let graph = this.graphs.get(flow);
    if (!graph) {
      const nodes = new Map<string, AnyRec>();
      for (const node of recordsOf(flow.nodes)) {
        const id = text(node.id);
        if (id !== undefined && !nodes.has(id)) nodes.set(id, node);
      }
      const outs = new Map<string, AnyRec[]>();
      for (const edge of recordsOf(flow.edges)) {
        const source = text(edge.source);
        if (source !== undefined) outs.set(source, [...(outs.get(source) ?? []), edge]);
      }
      this.graphs.set(flow, (graph = { nodes, outs }));
    }
    return graph;
  }

  outsOf(flow: AnyRec, node: AnyRec): readonly AnyRec[] {
    return this.graphOf(flow).outs.get(String(node.id)) ?? [];
  }

  /** Where the run goes on when `flow` ends. A flow with a start of its own ends its run there. */
  callersOf(flow: AnyRec): readonly CallSite[] {
    const name = text(flow.name);
    return name === undefined || resolveFlowTriggerKind(flow) !== undefined ? [] : (this.sites.get(name) ?? []);
  }

  /** Whether one of `nodes` can tell people, itself or through a flow it calls. */
  private tell(nodes: readonly AnyRec[], seen: Set<string> = new Set()): boolean {
    return nodes.some((node) => {
      const called = calledName(node);
      if (called === undefined) return !SILENT_NODE_TYPES.has(node.type);
      if (seen.has(called)) return false;
      seen.add(called);
      const flow = this.byName.get(called);
      return !flow || !Array.isArray(flow.nodes) || this.tell(recordsOf(flow.nodes).flatMap(withRegions), seen);
    });
  }

  /**
   * Whether the run can go on past a step without opening an approval. An
   * approval in a region is refused where the flow is parsed.
   */
  private canPass(node: AnyRec, open: ReadonlySet<AnyRec>): boolean {
    return withRegions(node).every((step) => {
      if (step.type === APPROVAL_NODE_TYPE) return approvesByItself(step);
      const called = calledName(step);
      const flow = called ? this.byName.get(called) : undefined;
      if (!flow) return true;
      if (open.has(flow)) return false;
      const ending = this.endingWays(flow, true, false, new Set([...open, flow]));
      return recordsOf(flow.nodes).some((n) => n.type === 'start' && ending.from(n, this.outsOf(flow, n)));
    });
  }

  /** Reading 1: whether a step that can tell people is reached over `edges` of `flow`, or behind a step that calls it. */
  reachesATeller(flow: AnyRec, edges: readonly AnyRec[], seen: Set<unknown> = new Set()): boolean {
    const { nodes, outs } = this.graphOf(flow);
    const queue = edges.map((e) => String(e.target));
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      const node = nodes.get(id);
      if (!node || seen.has(node)) continue;
      seen.add(node);
      if (this.tell(withRegions(node))) return true;
      queue.push(...(outs.get(id) ?? []).map((e) => String(e.target)));
    }
    return this.callersOf(flow).some((site) => {
      if (seen.has(site.call)) return false;
      seen.add(site.call);
      return this.tell(withRegions(site.top).filter((n) => n !== site.call))
        || this.reachesATeller(site.flow, this.outsOf(site.flow, site.top), seen);
    });
  }

  /** Whether a later approval, in this flow or one it calls, stands behind `edges`. */
  reachesAnApproval(flow: AnyRec, from: AnyRec, edges: readonly AnyRec[]): boolean {
    const { nodes, outs } = this.graphOf(flow);
    const seen = new Set<unknown>([from]);
    const queue = edges.map((e) => String(e.target));
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      const node = nodes.get(id);
      if (!node || seen.has(node)) continue;
      seen.add(node);
      if (this.approves(withRegions(node))) return true;
      queue.push(...(outs.get(id) ?? []).map((e) => String(e.target)));
    }
    return false;
  }

  /** Whether one of `nodes` is an approval, or calls a flow that holds one. */
  private approves(nodes: readonly AnyRec[], seen: Set<string> = new Set()): boolean {
    return nodes.some((node) => {
      if (node.type === APPROVAL_NODE_TYPE) return true;
      const called = calledName(node);
      if (!called || seen.has(called)) return false;
      seen.add(called);
      return this.approves(recordsOf(this.byName.get(called)?.nodes).flatMap(withRegions), seen);
    });
  }

  /** Reading 2: whether a run that takes `edges` out of `from` can end without opening an approval. */
  canEndUnopened(flow: AnyRec, from: AnyRec, edges: readonly AnyRec[], open: ReadonlySet<AnyRec> = new Set()): boolean {
    if (open.has(flow)) return false;
    const within = new Set([...open, flow]);
    const callers = this.callersOf(flow);
    const over = callers.length === 0
      || callers.some((site) => this.canEndUnopened(site.flow, site.top, this.outsOf(site.flow, site.top), within));
    return this.endingWays(flow, over, callers.length === 0, within).from(from, edges);
  }

  /**
   * Reading 2 within one flow, whose own end ends the run where `over`. An
   * `end` that refuses fails the step of a calling flow, so it counts where
   * `refused` says so.
   */
  private endingWays(flow: AnyRec, over: boolean, refused: boolean, open: ReadonlySet<AnyRec>): { from: (node: AnyRec, edges: readonly AnyRec[]) => boolean } {
    const ending = new Set<string>();
    // An edge without a condition is always taken, so each of those must lead
    // to an end; of the edges that are a choice, one is enough.
    const from = (node: AnyRec, all: readonly AnyRec[]): boolean => {
      // A `fault` edge is the way of a step that failed, not one the flow goes.
      const taken = all.filter((e) => e.type !== 'fault');
      if (taken.length === 0) return isRec(node.config) && node.config.outcome === 'refused' && node.type === 'end' ? refused : over;
      const always = ONE_BRANCH_NODE_TYPES.has(node.type) ? [] : taken.filter((e) => !e.condition && e.isDefault !== true);
      const endsAt = (e: AnyRec): boolean => ending.has(String(e.target));
      if (always.length > 0) return always.every(endsAt);
      // The one way on, and its condition does not hold: the run ends here.
      if (over && taken.length === 1 && taken[0]!.condition && !readsARecall(taken[0]!.condition)) return true;
      return taken.some(endsAt);
    };
    const passable = [...this.graphOf(flow).nodes].filter(([, node]) => this.canPass(node, open));
    // Grown until nothing is added, so a loop back does not count as an end.
    for (let size = -1; size !== ending.size;) {
      size = ending.size;
      for (const [id, node] of passable) {
        const outs = this.outsOf(flow, node);
        const ways = node.type === APPROVAL_NODE_TYPE ? edgesOfDecision(outs, 'approve') : outs;
        if (!ending.has(id) && ways !== null && from(node, ways)) ending.add(id);
      }
    }
    return { from };
  }
}

/** Approver types that always name somebody, as far as a flow shows. */
const NAMED_APPROVER_TYPES: ReadonlySet<string> = new Set(['user', 'platform_admin']);

/** Whether an approval step can approve with nobody deciding: its policy says so, and no approver is named outright. */
function approvesByItself(node: AnyRec): boolean {
  const config = isRec(node.config) ? node.config : {};
  return config.onEmptyApprovers === 'auto_approve'
    && !recordsOf(config.approvers).some((a) => typeof a.type === 'string' && NAMED_APPROVER_TYPES.has(canonicalApproverType(a.type)));
}

/** Whether a condition asks for a recall, which takes the `reject` edge and is no outcome. */
const readsARecall = (condition: unknown): boolean => /["']recall["']/.test(typeof condition === 'string' ? condition : isRec(condition) ? String(condition.source) : '');

/** The edges a decision takes, or `null` where no edge carries its label and another does (`flow-approval-decision-unrouted`). */
function edgesOfDecision(outs: readonly AnyRec[], outcome: Outcome): readonly AnyRec[] | null {
  const ways = outs.filter((e) => e.type !== 'fault');
  const claimed = ways.filter((e) => e.label === APPROVAL_BRANCH_LABELS[outcome]);
  return claimed.length > 0 ? claimed : ways.some((e) => text(e.label) !== undefined) ? null : ways;
}

/** The flow's `outcomeNotice` value that leaves only `outcome` to the flow. */
const onlyOn = (outcome: Outcome): string => `flow_on_${outcome}`;

/**
 * Report every outcome an approval step leaves to its flow and the flow tells
 * nobody. Pure `(stack) => Finding[]` (ADR-0019); safe on pre- or post-parse
 * stacks.
 */
export function validateApprovalOutcomeNotice(stack: AnyRec): ApprovalOutcomeNoticeFinding[] {
  const findings: ApprovalOutcomeNoticeFinding[] = [];
  if (!isRec(stack)) return findings;
  const flows = recordsOf(stack.flows);
  let inView: FlowsInView | undefined;

  flows.forEach((flow, flowIndex) => {
    recordsOf(flow.nodes).forEach((node, nodeIndex) => {
      const notice = node.type === APPROVAL_NODE_TYPE && isRec(node.config) ? node.config.outcomeNotice : undefined;
      const left = OUTCOMES.filter((outcome) => notice === 'flow' || notice === onlyOn(outcome));
      if (left.length === 0) return;
      // A call may cross packages, so every package's flows are in view.
      const view = (inView ??= new FlowsInView([
        ...flows,
        ...packagesOf(stack).flatMap((entry) => (isRec(entry.manifest) ? recordsOf(entry.manifest.flows) : [])),
      ]));
      const untold = left.filter((outcome) => {
        const edges = edgesOfDecision(view.outsOf(flow, node), outcome);
        return edges !== null && !view.reachesATeller(flow, edges) && view.canEndUnopened(flow, node, edges);
      });
      const label = flowNodeLabel(node, nodeIndex);
      const told = left.find((outcome) => !untold.includes(outcome));
      const setting = told ? onlyOn(told) : 'platform';
      const callable = resolveFlowTriggerKind(flow) === undefined && view.callersOf(flow).length === 0;
      for (const outcome of untold) {
        // Past a later approval the outcome is that step's, so a notice right behind the edge could come too early.
        const later = view.reachesAnApproval(flow, node, edgesOfDecision(view.outsOf(flow, node), outcome) ?? []);
        const ended = outcome === 'approve' ? 'approved' : 'rejected';
        findings.push({
          severity: 'warning',
          rule: FLOW_APPROVAL_OUTCOME_UNTOLD,
          where: `flow "${text(flow.name) ?? `#${flowIndex}`}" › node "${label}"`,
          path: `flows[${flowIndex}].nodes[${nodeIndex}].config.outcomeNotice`,
          message:
            `approval "${label}" leaves it to this flow to tell the submitter that the request was ${ended} ` +
            `(\`outcomeNotice: '${String(notice)}'\`), but no \`notify\` step can be reached from its \`${outcome}\` ` +
            `edge, and the platform sends nothing for that outcome, so the submitter is not told` +
            (later ? ' where the run ends without opening a later approval' : ''),
          hint:
            `Add a \`notify\` step to the submitter ${later ? 'where the run ends without a later approval' : `after the \`${outcome}\` edge`}, or set ` +
            `\`outcomeNotice: '${setting}'\` so that the platform tells them` +
            (callable ? '. Leave it as it is only if a flow that calls this one tells them' : ''),
          userTextParams: { flow: flowDisplayLabel(flow, flowIndex), node: label, outcome },
        });
      }
    });
  });
  return findings;
}
