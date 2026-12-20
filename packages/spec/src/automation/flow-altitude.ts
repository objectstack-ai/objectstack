// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * @module automation/flow-altitude
 *
 * **The flow-node types a business-altitude drawing folds away** (ADR-0051
 * §3.4, the `detail: business` projection of a `type: flow` metadata embed).
 *
 * A drawing at business altitude shows a reader the process, not the
 * plumbing: the infrastructure steps below are counted and hidden, every other
 * node is drawn by its label. `detail: technical` draws them all.
 *
 * ONE table, two readers, so they cannot drift:
 *
 *  - the docs viewer's `FlowView` (`element:metadata_viewer`), which decides
 *    which steps a manual's reader sees;
 *  - the i18n walk (`packages/lint`, `i18n/missing-flow`), which demands a
 *    translated label, `flows.<flow>.nodes.<node_id>.label`, for exactly the
 *    steps that viewer names at its default altitude (ruling 7076440876):
 *    every step it draws, and a folded step only where a drawn decision's
 *    branch list names it as the step the branch leads to.
 *
 * The branch list is the second rule the two readers share, so it lives here
 * too: {@link flowDecisionEdgeBranch} says which out-edges of a decision the
 * viewer lists (`decisionBranches`, `ui/packages/components`) and therefore
 * which folded steps the walk asks a label for (`decisionBranchTechnicalTargets`).
 *
 * Display only, except for two readers of
 * {@link FLOW_DECISION_DEFAULT_BRANCH_LABEL}: the automation engine, as the
 * fall-through branch of a run (the branch a decision reports when none of its
 * declared conditions matched, and the label `traverseNext` matches out-edges
 * on); and the flow-parse pause check (`decisionDefaultUnclaimed`, its
 * refusal and `traversalPasses` in `flow-concurrent-pause.ts`, applied by
 * `objectstack validate` and `registerFlow`), which models the engine's
 * reading. The Studio flow simulator (`flow-simulator.ts`, `ui/`) imports it
 * too, to model the same reading in a preview.
 */

/** The node types `detail: business` hides. Every other node type is a business step. */
export const FLOW_TECHNICAL_NODE_TYPES = Object.freeze([
  'script',
  'http',
  'connector_action',
  'assignment',
  'get_record',
  'create_record',
  'update_record',
  'delete_record',
  'boundary_event',
] as const);

const TECHNICAL = new Set<string>(FLOW_TECHNICAL_NODE_TYPES);

/** True when a node of `type` is folded away at business altitude. */
export function isFlowTechnicalNodeType(type: unknown): boolean {
  return typeof type === 'string' && TECHNICAL.has(type);
}

/**
 * The label a decision's fall-through branch carries: an out-edge labelled so
 * is taken when no condition matches. The automation engine
 * (`@objectstack/service-automation`) imports this constant as the branch a
 * decision reports when none of its declared conditions matched.
 */
export const FLOW_DECISION_DEFAULT_BRANCH_LABEL = 'default';

/**
 * How a drawing reads one out-edge of a `decision` node:
 *
 *  - `default` — the fall-through branch (`isDefault`, or, on a decision that
 *    declares `config.conditions`, the {@link FLOW_DECISION_DEFAULT_BRANCH_LABEL} label);
 *  - `edge` — a decision with no `config.conditions` is a gateway whose
 *    out-edges carry their own `condition`, so every out-edge is a branch;
 *  - `condition` — the declared condition whose `label` the edge's `label` names.
 */
export type FlowDecisionEdgeBranch =
  | { kind: 'default' }
  | { kind: 'edge' }
  | { kind: 'condition'; condition: Readonly<Record<string, unknown>> };

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Which branch of a decision the out-edge `edge` is, given the decision's
 * `config.conditions` as authored; `undefined` for an edge no declared branch
 * claims (an out-edge of a `conditions` decision that is not `isDefault` and
 * carries either no string label or a label neither a condition nor the
 * default claims), which a drawing leaves out.
 *
 * `undefined` is the drawing's answer, not a promise that a run never takes
 * the edge. The engine's `traverseNext` narrows to the out-edges that claim
 * the branch the decision computed; when NO out-edge claims it (for example
 * a matched condition whose label no edge carries), it logs a warning and
 * evaluates every out-edge, these unclaimed ones included. It also drops
 * `type: 'fault'` out-edges before branch selection, which this function does
 * not filter. In a flow whose every computed branch is claimed by an
 * out-edge, branch selection takes only edges a drawing shows. A fault edge
 * is taken on the node's runtime failure, never as a branch
 * (`followFaultEdge`): a guard refusal is never routed, and only the first
 * fault edge declared on the node is followed, and only where its target
 * exists. So a `conditions` decision's fault edge that this function answers
 * `undefined` for is left out of the drawing and still taken when the
 * decision fails. Nor is every edge taken as it is drawn: on a `conditions`
 * decision, an `isDefault` edge beside an edge labelled
 * {@link FLOW_DECISION_DEFAULT_BRANCH_LABEL} is drawn as the default but
 * never claimed as the default.
 *
 * The one rule both readers apply: the docs viewer's branch list
 * (`decisionBranches`) and the i18n walk's folded branch targets
 * (`decisionBranchTechnicalTargets`, `packages/lint`).
 */
export function flowDecisionEdgeBranch(edge: unknown, conditions: unknown): FlowDecisionEdgeBranch | undefined {
  if (!isPlainRecord(edge)) return undefined;
  const declared = Array.isArray(conditions) ? conditions.filter(isPlainRecord) : [];
  if (edge.isDefault === true || (declared.length > 0 && edge.label === FLOW_DECISION_DEFAULT_BRANCH_LABEL)) {
    return { kind: 'default' };
  }
  if (declared.length === 0) return { kind: 'edge' };
  const label = edge.label;
  if (typeof label !== 'string') return undefined;
  const condition = declared.find((c) => c.label === label);
  return condition ? { kind: 'condition', condition } : undefined;
}
