// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, Execution item 7 "The check"; #37766] The ONE judge of the
 * conditions an approval opens on, wherever they are asked.
 *
 * Two doors ask it, and both read this module so that they cannot disagree:
 *
 *  - **The approval's first request** (`@objectstack/plugin-approvals`,
 *    `ApprovalService.judgeOpening`), which reads the engine as it holds the
 *    approval and refuses the request. That stays the rule (ADR-0162 D5).
 *  - **Authoring** (`@objectstack/lint`, `validateApprovalClosedStates`, a
 *    member of the reference-integrity suite in the shared author-time rule
 *    table), which `os validate`, `os build`, `os lint` and the runtime publish
 *    door run on what is in view, and refuses the author (maintainer ruling
 *    7253749311 on #37766, option D).
 *
 * Both depend on this package, which depends on `@objectstack/spec` alone, as
 * `flow-cycle.ts` is shared between the engine and the authoring gate. The
 * first request reads asynchronously ({@link judgeApprovalOpening}); the
 * authoring rule reads a stack in hand ({@link judgeApprovalOpeningSync}). The
 * two drivers walk the approval through one generator
 * ({@link approvalFlowWalk}) and judge it with one function, so the verdict
 * has one copy.
 *
 * An approval is one passage of a record through its approval flow, taken as
 * a whole: the flow its root run was started on, and every flow a `subflow`
 * or a `map` in it names, to any depth. This module reads that whole once and
 * answers three things:
 *
 *  1. **Whether the approval touches an object that declares `closedStates`**:
 *     a step of it can act on such an object. Only then is anything stamped or
 *     refused.
 *  2. **The set of nodes that stand between two steps** ({@link OpeningJudgement.between}),
 *     which each request of the approval carries from its opening, so that the
 *     plugin can later place a stop or a pause against it (ADR-0162 item 8,
 *     design note 7210179412 question 3, T2). It is stamped for every approval
 *     that touches such an object, also one the conditions do not concern.
 *  3. **What is missing**, for every step whose mirror field the object closes
 *     on at a status the mirror writes for a request that is not abandoned
 *     (`pending`, `returned`, `approved`, `rejected`): the five conditions of
 *     ADR-0162 D5 as revised on 2026-11-27, the approval's unread parts, and
 *     the host's `job` service.
 *
 * Between two steps means after a step is decided, whichever way, and before
 * the next step opens; the next step can be the same step opened again (a
 * `map` body or a `loop` body that holds one). The read is a reachability
 * over one graph of the whole approval: every node of every flow, a `subflow`
 * or a `map` joined to the body it calls, every region (`loop`, `parallel`,
 * `try_catch`) joined to its container. It is context-insensitive and errs one
 * way only: a node that could stand between two steps on some path counts as
 * standing there. A stop wrongly read as "between" costs a resubmission; the
 * other error would close a document on an unfinished approval (ADR-0162 D5).
 *
 * Pure over a {@link OpeningCheckSource}: each door hands it the readers it
 * has, and the tests hand it fixtures.
 */

import { FLOW_REGION_SLOTS_BY_TYPE } from '@objectstack/spec/automation';

/** The statuses the mirror writes for a request that is not abandoned. */
const IN_APPROVAL_STATUSES = ['pending', 'returned', 'approved', 'rejected'] as const;
/** The statuses of a request whose option may carry no `visibleWhen` (D5 condition 3). */
const REQUEST_STATUSES = ['pending', 'returned', 'approved', 'rejected', 'recalled'] as const;
/** The node types that have no executor and cannot pause (N43). */
const STRUCTURAL_TYPES: ReadonlySet<string> = new Set(['start', 'end']);
/** The type of an approval step. */
const APPROVAL_TYPE = 'approval';
/** The revise window of a returned request: not a pause between two steps (D5, ADR-0044). */
const REVISE_WINDOW_TYPE = 'approval_revise';
/** The two node types that call another flow; they are read by their bodies. */
const CALL_TYPES: ReadonlySet<string> = new Set(['subflow', 'map']);
/** How many flows one approval may name before it is read as not readable whole. */
const MAX_FLOWS = 64;
/** How many region levels the read descends. */
const MAX_REGION_DEPTH = 16;
/** How many `aliasOf` hops a node type's descriptor is followed. */
const MAX_ALIAS_HOPS = 8;

/** A flow body as the engine holds it: the parts this check reads. */
export interface OpeningFlowBody {
  nodes?: ReadonlyArray<OpeningFlowNode>;
  edges?: ReadonlyArray<OpeningFlowEdge>;
}
export interface OpeningFlowNode {
  id: string;
  type?: string;
  label?: string;
  config?: Record<string, unknown> | null;
}
export interface OpeningFlowEdge {
  source: string;
  target: string;
}

/** A flow the check read, by the key the engine files it under. */
export interface OpeningFlow {
  key: string;
  body: OpeningFlowBody;
}

/** The readers the check needs. Every one answers, never throws: the service wraps its reads. */
export interface OpeningCheckSource {
  /** The object definition registered under `name`, or `undefined`. */
  objectSchema(name: string): unknown;
  /**
   * The flow a `subflow` or a `map` of the flow filed under `callerKey` names
   * as `name`; `null` when it cannot be read. {@link judgeApprovalOpeningSync}
   * reads a promise as a flow it cannot read.
   */
  calleeFlow(name: string, callerKey: string): OpeningFlow | null | Promise<OpeningFlow | null>;
  /**
   * The published descriptor of a node type: `undefined` where the type
   * publishes none, `'unread'` where the engine cannot be asked.
   */
  nodeDescriptor(type: string): { supportsPause?: unknown; aliasOf?: unknown } | undefined | 'unread';
  /** Whether the host runs the plugin's sweeps, the reconciler of ADR-0162 item 8 (a `job` service). */
  hostRunsReconciler: boolean;
}

/** One thing that keeps the approval from opening. */
export type OpeningGap =
  | { kind: 'no_pending_option'; flow: string; step: string; object: string; field: string }
  | { kind: 'closes_in_flight'; flow: string; step: string; object: string; field: string; value: string }
  | { kind: 'state_machine_no_pending'; flow: string; step: string; object: string; field: string; value: string; rule: string }
  | { kind: 'readonly_when'; flow: string; step: string; object: string; field: string }
  | { kind: 'option_visible_when'; flow: string; step: string; object: string; field: string; value: string }
  | { kind: 'other_field'; flow: string; step: string; object: string; field: string; other: string }
  | { kind: 'no_field'; flow: string; step: string; object: string; field: string }
  | { kind: 'pause_between_steps'; flow: string; node: string; type: string; object: string }
  | { kind: 'map_with_approval'; flow: string; node: string; object: string }
  | { kind: 'unreadable_flow'; flow: string }
  | { kind: 'no_job_service'; object: string };

/** One node of the between-two-steps set: the flow it is in, by the key the engine files it under, and its id. */
export interface BetweenNode {
  flow: string;
  node: string;
}

/** What the check answers for an approval's first request. */
export interface OpeningJudgement {
  /** Whether a step of the approval can act on an object that declares `closedStates`. */
  touchesClosedStates: boolean;
  /** The nodes that stand between two steps, sorted; stamped only where {@link touchesClosedStates}. */
  between: BetweenNode[];
  /** What keeps the approval from opening; empty when it opens. */
  gaps: OpeningGap[];
}

/** What the check is handed about the run that opens the request. */
export interface OpeningCheckInput {
  /** The flow the approval's root run was started on, read by the caller; `null` when it could not be read. */
  rootFlow: OpeningFlow | null;
  /** The flow name of the root run, for a refusal that names an unread root flow. */
  rootFlowName: string;
  /** The object of the root run's record; `null` for a root run that carries none (a batch). */
  rootObject: string | null;
}

/** An object's declared closed values, field → values, or `undefined` when it declares none. */
export function closedValuesOf(schema: unknown): ReadonlyMap<string, ReadonlySet<string>> | undefined {
  const declared = (schema as { closedStates?: unknown } | null | undefined)?.closedStates;
  if (!declared || typeof declared !== 'object' || Array.isArray(declared)) return undefined;
  const out = new Map<string, ReadonlySet<string>>();
  for (const [field, values] of Object.entries(declared as Record<string, unknown>)) {
    if (!Array.isArray(values)) continue;
    const set = new Set(values.filter((v): v is string => typeof v === 'string'));
    if (set.size > 0) out.set(field, set);
  }
  return out.size > 0 ? out : undefined;
}

/** A vertex of the approval's graph. A node is one vertex; a container or a call is two (its entry and its exit). */
type Vertex = string;

interface StepInfo {
  flow: string;
  node: OpeningFlowNode;
  field: string | undefined;
}

interface MapInfo {
  flow: string;
  node: OpeningFlowNode;
  callee: string | null;
  /** Whether the node shows that none of its items is a record (items written out, none of them one). */
  noRecordItems: boolean;
}

/** One read the walk asks of its driver: the flow a call node names. */
export interface ApprovalFlowRead {
  name: string;
  callerKey: string;
}

/** What the walk of an approval's flows answers. */
export interface ApprovalFlowWalk {
  flows: Map<string, OpeningFlowBody>;
  calls: Map<string, Array<{ node: OpeningFlowNode; callee: string | null; kind: 'subflow' | 'map' }>>;
  gaps: OpeningGap[];
}

/**
 * Read every flow of the approval, to any depth, from its root: a generator
 * that yields each read it needs ({@link ApprovalFlowRead}) and is resumed
 * with the flow read, or `null`. The two drivers below answer the reads, one
 * awaiting them and one not, so the walk has one copy.
 */
export function* approvalFlowWalk(root: OpeningFlow): Generator<ApprovalFlowRead, ApprovalFlowWalk, OpeningFlow | null> {
  const gaps: OpeningGap[] = [];
  const flows = new Map<string, OpeningFlowBody>();
  /** For each flow: the flows it calls, by call node, with how the call hands objects down. */
  const calls = new Map<string, Array<{ node: OpeningFlowNode; callee: string | null; kind: 'subflow' | 'map' }>>();
  const queue: OpeningFlow[] = [root];
  flows.set(root.key, root.body);
  while (queue.length > 0) {
    const { key, body } = queue.shift()!;
    const out: Array<{ node: OpeningFlowNode; callee: string | null; kind: 'subflow' | 'map' }> = [];
    for (const node of allNodes(body)) {
      if (!node.type || !CALL_TYPES.has(node.type)) continue;
      const name = typeof node.config?.flowName === 'string' ? node.config.flowName : '';
      if (!name) {
        gaps.push({ kind: 'unreadable_flow', flow: `${key} › ${node.id}` });
        out.push({ node, callee: null, kind: node.type as 'subflow' | 'map' });
        continue;
      }
      const callee = yield { name, callerKey: key };
      if (!callee) {
        gaps.push({ kind: 'unreadable_flow', flow: name });
        out.push({ node, callee: null, kind: node.type as 'subflow' | 'map' });
        continue;
      }
      out.push({ node, callee: callee.key, kind: node.type as 'subflow' | 'map' });
      if (!flows.has(callee.key)) {
        if (flows.size >= MAX_FLOWS) {
          gaps.push({ kind: 'unreadable_flow', flow: name });
          continue;
        }
        flows.set(callee.key, callee.body);
        queue.push(callee);
      }
    }
    calls.set(key, out);
  }
  return { flows, calls, gaps };
}

/**
 * Read the approval whole and judge it, awaiting each read (the first
 * request). Never throws: a part that cannot be read is a gap
 * ({@link OpeningGap} `unreadable_flow`), and an approval with one cannot be
 * judged, so it does not open.
 */
export async function judgeApprovalOpening(input: OpeningCheckInput, source: OpeningCheckSource): Promise<OpeningJudgement> {
  if (!input.rootFlow) return unreadRoot(input);
  const walk = approvalFlowWalk(input.rootFlow);
  let step = walk.next();
  while (!step.done) step = walk.next(await source.calleeFlow(step.value.name, step.value.callerKey));
  return judgeWalkedApproval(input, input.rootFlow, step.value, source);
}

/**
 * The same judgement over readers that answer at once (a stack in hand: the
 * authoring rule). A read answered with a promise is a flow it cannot read.
 */
export function judgeApprovalOpeningSync(input: OpeningCheckInput, source: OpeningCheckSource): OpeningJudgement {
  if (!input.rootFlow) return unreadRoot(input);
  const walk = approvalFlowWalk(input.rootFlow);
  let step = walk.next();
  while (!step.done) {
    const read = source.calleeFlow(step.value.name, step.value.callerKey);
    step = walk.next(read instanceof Promise ? null : read);
  }
  return judgeWalkedApproval(input, input.rootFlow, step.value, source);
}

function unreadRoot(input: OpeningCheckInput): OpeningJudgement {
  return { touchesClosedStates: true, between: [], gaps: [{ kind: 'unreadable_flow', flow: input.rootFlowName }] };
}

/** Judge an approval whose flows {@link approvalFlowWalk} has read. */
function judgeWalkedApproval(
  input: OpeningCheckInput,
  rootFlow: OpeningFlow,
  walked: ApprovalFlowWalk,
  source: OpeningCheckSource,
): OpeningJudgement {
  const { flows, calls } = walked;
  const gaps: OpeningGap[] = [...walked.gaps];

  // ── 2. The objects each flow's steps can act on ───────────────────────────
  // The root flow acts on the root run's record. A `subflow` body acts on its
  // caller's record. A `map` body acts on an item where the item is a record,
  // on the object the node names for its items (else its caller's), and on its
  // caller's record where the item is not one; the check cannot read ahead
  // whether an item is a record unless the items are written out in the node.
  // Wider than a run: there an item is a record only where the node names its
  // object, and any other item starts its flow with no record.
  const objects = new Map<string, Set<string>>();
  for (const key of flows.keys()) objects.set(key, new Set());
  if (input.rootObject) objects.get(rootFlow.key)!.add(input.rootObject);
  const maps: MapInfo[] = [];
  for (const [key, list] of calls) {
    for (const call of list) {
      if (call.kind === 'map') maps.push({ flow: key, node: call.node, callee: call.callee, noRecordItems: itemsShowNoRecord(call.node) });
    }
  }
  for (let changed = true, rounds = 0; changed && rounds <= flows.size + 1; rounds++) {
    changed = false;
    for (const [key, list] of calls) {
      const mine = objects.get(key)!;
      for (const call of list) {
        if (!call.callee) continue;
        const theirs = objects.get(call.callee)!;
        const before = theirs.size;
        if (call.kind === 'subflow') {
          for (const o of mine) theirs.add(o);
        } else {
          const items = mapItems(call.node);
          const anyRecord = items === undefined || items.some(isRecordItem);
          const anyOther = items === undefined || items.some((i) => !isRecordItem(i));
          if (anyOther) for (const o of mine) theirs.add(o);
          if (anyRecord) {
            const itemObject = typeof call.node.config?.itemObject === 'string' && call.node.config.itemObject
              ? call.node.config.itemObject : undefined;
            if (itemObject) theirs.add(itemObject);
            else for (const o of mine) theirs.add(o);
          }
        }
        if (theirs.size !== before) changed = true;
      }
    }
  }

  // ── 3. The steps, and whether the approval touches a closing object ───────
  const steps: StepInfo[] = [];
  for (const [key, body] of flows) {
    for (const node of allNodes(body)) {
      if (node.type !== APPROVAL_TYPE) continue;
      const field = typeof node.config?.approvalStatusField === 'string' && node.config.approvalStatusField
        ? node.config.approvalStatusField : undefined;
      steps.push({ flow: key, node, field });
    }
  }
  const declaring = (object: string) => closedValuesOf(source.objectSchema(object)) !== undefined;
  const touchesClosedStates = gaps.length > 0
    || steps.some((s) => [...objects.get(s.flow)!].some(declaring));
  if (!touchesClosedStates) return { touchesClosedStates: false, between: [], gaps: [] };

  // ── 4. The nodes between two steps ────────────────────────────────────────
  const graph = buildGraph(flows, calls);
  const stepVertices = steps.map((s) => vertexOf(s.flow, s.node.id));
  const after = reach(graph.succ, stepVertices);
  const before = reach(graph.pred, stepVertices);
  const betweenKeys = new Set<string>();
  const pausing: Array<{ flow: string; node: OpeningFlowNode }> = [];
  // A node other than a step is between two steps where a step can come
  // before it and a step can follow it. A step is in the set where a step can
  // follow it: a run that stops on a step decided with no later step logged
  // (design note question 3, T2) stopped between two steps exactly then.
  for (const [vertex, owner] of graph.owner) {
    if (!before.has(vertex)) continue;
    const isStep = owner.node.type === APPROVAL_TYPE;
    if (!isStep && !after.has(vertex)) continue;
    const k = `${owner.flow}\u0000${owner.node.id}`;
    if (betweenKeys.has(k)) continue;
    betweenKeys.add(k);
    if (!isStep && canPause(owner.node, source)) pausing.push(owner);
  }
  // A `map` or a `loop` whose body holds a step stands between two steps
  // where it is entered before a step and left after one: between one item's
  // (one pass's) step and the next, the run is parked at the node or back on
  // it. A `subflow` is not: its body runs once.
  for (const { flow, node } of graph.owner.values()) {
    if (node.type !== 'map' && node.type !== 'loop') continue;
    if (before.has(vertexOf(flow, node.id, 'in')) && after.has(vertexOf(flow, node.id, 'out'))) {
      betweenKeys.add(`${flow}\u0000${node.id}`);
    }
  }
  const between = [...betweenKeys]
    .map((k) => { const [flow, node] = k.split('\u0000'); return { flow, node }; })
    .sort((a, b) => (a.flow === b.flow ? cmp(a.node, b.node) : cmp(a.flow, b.flow)));

  // ── 5. The conditions, for every step they concern ────────────────────────
  const concernedObjects = new Set<string>();
  for (const step of steps) {
    for (const object of objects.get(step.flow)!) {
      const schema = source.objectSchema(object);
      const closed = closedValuesOf(schema);
      if (!closed || !step.field) continue;
      const values = closed.get(step.field);
      if (!values || !IN_APPROVAL_STATUSES.some((s) => values.has(s))) continue;
      concernedObjects.add(object);
      judgeField(step, object, step.field, schema, values, gaps);
      // Condition 4: every step that can act on a record of the object names that field.
      for (const other of steps) {
        if (other === step || !objects.get(other.flow)!.has(object)) continue;
        if (other.field === step.field) continue;
        if (other.field) gaps.push({ kind: 'other_field', flow: other.flow, step: other.node.id, object, field: step.field, other: other.field });
        else gaps.push({ kind: 'no_field', flow: other.flow, step: other.node.id, object, field: step.field });
      }
    }
  }
  if (concernedObjects.size > 0) {
    const object = [...concernedObjects].sort(cmp)[0];
    // Condition 5: no node that can pause the run of itself stands between two steps.
    for (const p of pausing) {
      gaps.push({ kind: 'pause_between_steps', flow: p.flow, node: p.node.id, type: String(p.node.type ?? ''), object });
    }
    // Condition 5, its second half: no `map` with an approval step in its body,
    // at any depth, where the parent's object is one the conditions concern,
    // unless the node shows that none of its items is a record.
    const holdsStep = flowsHoldingSteps(flows, calls, steps);
    for (const m of maps) {
      if (!m.callee || !holdsStep.has(m.callee) || m.noRecordItems) continue;
      const parentObjects = [...objects.get(m.flow)!].filter((o) => concernedObjects.has(o)).sort(cmp);
      if (parentObjects.length > 0) gaps.push({ kind: 'map_with_approval', flow: m.flow, node: m.node.id, object: parentObjects[0] });
    }
  }

  // ── 6. The host ───────────────────────────────────────────────────────────
  if (!source.hostRunsReconciler) {
    const object = steps.flatMap((s) => [...objects.get(s.flow)!]).filter(declaring).sort(cmp)[0];
    if (object) gaps.push({ kind: 'no_job_service', object });
  }

  return { touchesClosedStates, between, gaps: dedupe(gaps) };
}

/** D5 conditions 1 to 3, on the field `field` of `object`, for `step`. */
function judgeField(
  step: StepInfo, object: string, field: string, schema: unknown,
  closed: ReadonlySet<string>, gaps: OpeningGap[],
): void {
  const flow = step.flow;
  const stepId = step.node.id;
  const def = (schema as { fields?: Record<string, unknown> } | undefined)?.fields?.[field] as
    { options?: unknown; readonlyWhen?: unknown } | undefined;
  const options = Array.isArray(def?.options) ? def!.options as unknown[] : [];
  const optionOf = (value: string): Record<string, unknown> | undefined => {
    for (const o of options) {
      if (o && typeof o === 'object' && String((o as { value?: unknown }).value) === value) return o as Record<string, unknown>;
    }
    return undefined;
  };
  const declares = (value: string) => options.some((o) => (o && typeof o === 'object' ? String((o as { value?: unknown }).value) : String(o)) === value);

  // 1. The field declares `pending`, and the object closes on neither `pending` nor `returned`.
  if (!declares('pending')) gaps.push({ kind: 'no_pending_option', flow, step: stepId, object, field });
  for (const value of ['pending', 'returned']) {
    if (closed.has(value)) gaps.push({ kind: 'closes_in_flight', flow, step: stepId, object, field, value });
  }

  // 2. A `state_machine` rule on the field that declares the moves out of a
  //    closed `approved` or `rejected` has `pending` among them.
  const rules = (schema as { validations?: unknown } | undefined)?.validations;
  if (Array.isArray(rules)) {
    for (const rule of rules) {
      const r = rule as { type?: unknown; field?: unknown; active?: unknown; transitions?: unknown; name?: unknown } | null;
      if (!r || r.type !== 'state_machine' || r.field !== field || r.active === false) continue;
      const transitions = r.transitions && typeof r.transitions === 'object' ? r.transitions as Record<string, unknown> : {};
      for (const value of ['approved', 'rejected']) {
        if (!closed.has(value) || !Object.prototype.hasOwnProperty.call(transitions, value)) continue;
        const moves = transitions[value];
        if (!Array.isArray(moves) || !moves.includes('pending')) {
          gaps.push({ kind: 'state_machine_no_pending', flow, step: stepId, object, field, value, rule: String(r.name ?? '') });
        }
      }
    }
  }

  // 3. The field carries no `readonlyWhen`, and none of its options for a request's status carries a `visibleWhen`.
  if (def?.readonlyWhen != null) gaps.push({ kind: 'readonly_when', flow, step: stepId, object, field });
  for (const value of REQUEST_STATUSES) {
    const option = optionOf(value);
    if (option && option.visibleWhen != null) gaps.push({ kind: 'option_visible_when', flow, step: stepId, object, field, value });
  }
}

/** Whether a node can pause the run of itself, by what its type declares (D5 condition 5, N43). */
function canPause(node: OpeningFlowNode, source: OpeningCheckSource): boolean {
  const type = node.type;
  if (!type) return true; // a node it cannot place counts as one that can
  if (STRUCTURAL_TYPES.has(type) || type === APPROVAL_TYPE || type === REVISE_WINDOW_TYPE || CALL_TYPES.has(type)) return false;
  let descriptor = source.nodeDescriptor(type);
  for (let hop = 0; descriptor && descriptor !== 'unread' && typeof descriptor.aliasOf === 'string' && hop < MAX_ALIAS_HOPS; hop++) {
    const canonical = source.nodeDescriptor(descriptor.aliasOf as string);
    if (!canonical || canonical === 'unread' || canonical === descriptor) break;
    descriptor = canonical;
  }
  if (descriptor === 'unread' || descriptor === undefined) return true;
  return descriptor.supportsPause === true;
}

/** Every node of a body, its regions' nodes included, to {@link MAX_REGION_DEPTH}. */
function allNodes(body: OpeningFlowBody): OpeningFlowNode[] {
  const out: OpeningFlowNode[] = [];
  const visit = (nodes: ReadonlyArray<OpeningFlowNode> | undefined, depth: number) => {
    for (const node of nodes ?? []) {
      if (!node || typeof node !== 'object' || typeof node.id !== 'string') continue;
      out.push(node);
      if (depth >= MAX_REGION_DEPTH) continue;
      for (const region of regionsOf(node)) visit(region.nodes, depth + 1);
    }
  };
  visit(body.nodes, 0);
  return out;
}

/** The regions a container node holds, in slot order. */
function regionsOf(node: OpeningFlowNode): Array<{ slot: string; region: OpeningFlowBody } & OpeningFlowBody> {
  const slots = node.type ? FLOW_REGION_SLOTS_BY_TYPE.get(node.type) : undefined;
  if (!slots) return [];
  const out: Array<{ slot: string; region: OpeningFlowBody } & OpeningFlowBody> = [];
  for (const slot of slots) {
    const value = node.config?.[slot.key];
    const list = slot.arity === 'many' ? (Array.isArray(value) ? value : []) : (value ? [value] : []);
    list.forEach((raw, i) => {
      // A `parallel` branch carries its region beside its name; read either shape.
      const region = raw && typeof raw === 'object' && 'region' in (raw as object)
        ? (raw as { region?: OpeningFlowBody }).region : raw as OpeningFlowBody;
      if (region && typeof region === 'object') {
        out.push({ slot: `${slot.key}[${i}]`, region, nodes: region.nodes, edges: region.edges });
      }
    });
  }
  return out;
}

/** The items a `map` node writes out in itself, or `undefined` where they are read from an expression. */
function mapItems(node: OpeningFlowNode): unknown[] | undefined {
  const collection = node.config?.collection;
  return Array.isArray(collection) ? collection : undefined;
}

/** Whether an item is a record, read as the `map` node reads it (an object with a string `id`). */
function isRecordItem(item: unknown): boolean {
  return item != null && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string';
}

/** Whether a `map` node shows that none of its items is a record: its items are written out, and none is one. */
function itemsShowNoRecord(node: OpeningFlowNode): boolean {
  const items = mapItems(node);
  return items !== undefined && !items.some(isRecordItem);
}

/** The flows whose body holds an approval step at any depth, through the flows it calls. */
function flowsHoldingSteps(
  flows: Map<string, OpeningFlowBody>,
  calls: Map<string, Array<{ callee: string | null }>>,
  steps: StepInfo[],
): Set<string> {
  const holds = new Set(steps.map((s) => s.flow));
  for (let changed = true, rounds = 0; changed && rounds <= flows.size + 1; rounds++) {
    changed = false;
    for (const [key, list] of calls) {
      if (holds.has(key)) continue;
      if (list.some((c) => c.callee && holds.has(c.callee))) { holds.add(key); changed = true; }
    }
  }
  return holds;
}

function vertexOf(flow: string, node: string, part = ''): Vertex {
  return `${flow}\u0000${node}\u0000${part}`;
}

interface Graph {
  succ: Map<Vertex, Set<Vertex>>;
  pred: Map<Vertex, Set<Vertex>>;
  /** Each vertex that stands for a node, with the node and its flow. Synthetic vertices are absent. */
  owner: Map<Vertex, { flow: string; node: OpeningFlowNode }>;
}

/**
 * One graph of the whole approval. A plain node is one vertex. A container
 * (`loop`, `parallel`, `try_catch`) and a call (`subflow`, `map`) are two, its
 * entry and its exit, joined through the regions or the body it runs:
 *  - a region or a called body is entered from the entry and left to the exit;
 *  - a `loop` body and a `map` body may run again (exit → entry) or not at all
 *    (entry → exit);
 *  - the branches of a `parallel` may interleave, so each branch's exit leads
 *    into every other branch;
 *  - every node of a `try` region may fail into its `catch` region and to the
 *    container's exit;
 *  - an edge of the flow, a `fault` edge included, leads from its source's exit
 *    to its target's entry.
 * A step is one vertex: its decision leaves it.
 */
function buildGraph(
  flows: Map<string, OpeningFlowBody>,
  calls: Map<string, Array<{ node: OpeningFlowNode; callee: string | null; kind: 'subflow' | 'map' }>>,
): Graph {
  const succ = new Map<Vertex, Set<Vertex>>();
  const pred = new Map<Vertex, Set<Vertex>>();
  const owner = new Map<Vertex, { flow: string; node: OpeningFlowNode }>();
  const link = (a: Vertex, b: Vertex) => {
    if (!succ.has(a)) succ.set(a, new Set());
    if (!pred.has(b)) pred.set(b, new Set());
    succ.get(a)!.add(b);
    pred.get(b)!.add(a);
  };
  const entryOfFlow = (key: string) => vertexOf(key, '', 'flow-entry');
  const exitOfFlow = (key: string) => vertexOf(key, '', 'flow-exit');
  const calleeOf = new Map<string, { callee: string | null; kind: 'subflow' | 'map' }>();
  for (const [key, list] of calls) for (const c of list) calleeOf.set(`${key}\u0000${c.node.id}`, c);

  const isCompound = (node: OpeningFlowNode) => !!node.type && (CALL_TYPES.has(node.type) || FLOW_REGION_SLOTS_BY_TYPE.has(node.type));
  const inOf = (flow: string, node: OpeningFlowNode) => vertexOf(flow, node.id, isCompound(node) ? 'in' : '');
  const outOf = (flow: string, node: OpeningFlowNode) => vertexOf(flow, node.id, isCompound(node) ? 'out' : '');

  /** Wire one graph (a flow's top level or a region); answers its entry and exit vertices. */
  const wire = (flow: string, nodes: ReadonlyArray<OpeningFlowNode> | undefined, edges: ReadonlyArray<OpeningFlowEdge> | undefined, depth: number):
    { entries: Vertex[]; exits: Vertex[]; inner: Vertex[] } => {
    const list = (nodes ?? []).filter((n) => n && typeof n === 'object' && typeof n.id === 'string');
    const byId = new Map(list.map((n) => [n.id, n]));
    const inner: Vertex[] = [];
    const hasIn = new Set<string>();
    const hasOut = new Set<string>();
    for (const e of edges ?? []) {
      const a = byId.get(e?.source);
      const b = byId.get(e?.target);
      if (!a || !b) continue;
      link(outOf(flow, a), inOf(flow, b));
      hasOut.add(a.id);
      hasIn.add(b.id);
    }
    for (const node of list) {
      const vin = inOf(flow, node);
      const vout = outOf(flow, node);
      owner.set(vin, { flow, node });
      owner.set(vout, { flow, node });
      inner.push(vin);
      if (vout !== vin) inner.push(vout);
      const call = calleeOf.get(`${flow}\u0000${node.id}`);
      if (call) {
        if (call.callee) {
          link(vin, entryOfFlow(call.callee));
          link(exitOfFlow(call.callee), vout);
          if (call.kind === 'map') link(exitOfFlow(call.callee), entryOfFlow(call.callee));
        } else {
          link(vin, vout);
        }
        if (call.kind === 'map') link(vin, vout);
        continue;
      }
      const regions = depth < MAX_REGION_DEPTH ? regionsOf(node) : [];
      if (node.type && FLOW_REGION_SLOTS_BY_TYPE.has(node.type)) {
        const wired = regions.map((r) => ({ slot: r.slot, ...wire(flow, r.nodes, r.edges, depth + 1) }));
        if (wired.length === 0) link(vin, vout);
        if (node.type === 'try_catch') {
          const tryR = wired.filter((w) => w.slot.startsWith('try'));
          const catchR = wired.filter((w) => w.slot.startsWith('catch'));
          for (const t of tryR) {
            for (const e of t.entries) link(vin, e);
            for (const x of t.exits) link(x, vout);
            for (const v of t.inner) {
              link(v, vout);
              for (const c of catchR) for (const e of c.entries) link(v, e);
            }
          }
          for (const c of catchR) for (const x of c.exits) link(x, vout);
        } else {
          for (const w of wired) {
            for (const e of w.entries) link(vin, e);
            for (const x of w.exits) link(x, vout);
          }
          if (node.type === 'loop') {
            link(vin, vout);
            for (const w of wired) for (const x of w.exits) for (const e of w.entries) link(x, e);
          }
          if (node.type === 'parallel') {
            for (const a of wired) for (const b of wired) {
              if (a === b) continue;
              for (const x of a.exits) for (const e of b.entries) link(x, e);
            }
          }
        }
      }
    }
    const entries = list.filter((n) => (depth === 0 ? n.type === 'start' || !hasIn.has(n.id) : !hasIn.has(n.id))).map((n) => inOf(flow, n));
    const exits = list.filter((n) => !hasOut.has(n.id)).map((n) => outOf(flow, n));
    return { entries, exits, inner };
  };

  for (const [key, body] of flows) {
    const { entries, exits } = wire(key, body.nodes, body.edges, 0);
    for (const e of entries) link(entryOfFlow(key), e);
    for (const x of exits) link(x, exitOfFlow(key));
  }
  return { succ, pred, owner };
}

/** The vertices reachable from `starts` by one edge or more. */
function reach(edges: Map<Vertex, Set<Vertex>>, starts: Vertex[]): Set<Vertex> {
  const seen = new Set<Vertex>();
  const stack: Vertex[] = [];
  for (const s of starts) for (const n of edges.get(s) ?? []) stack.push(n);
  while (stack.length > 0) {
    const v = stack.pop()!;
    if (seen.has(v)) continue;
    seen.add(v);
    for (const n of edges.get(v) ?? []) if (!seen.has(n)) stack.push(n);
  }
  return seen;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function dedupe(gaps: OpeningGap[]): OpeningGap[] {
  const seen = new Set<string>();
  return gaps.filter((g) => {
    const k = JSON.stringify(g);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
