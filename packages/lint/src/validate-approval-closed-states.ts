// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0162 D5, Execution item 7; #37766 N45, maintainer ruling 7253749311,
 * option D] An approval that could not show itself in progress on a field its
 * object closes on is refused where it is authored, at every authoring door.
 *
 * The rule is the refusal at the approval's first request
 * (`@objectstack/plugin-approvals`): only that request has every part of the
 * approval in hand. This member reports the same conditions earlier, wherever
 * the parts are in view together, and refuses the author: `os validate`,
 * `os build` and `os lint` on a project's stack, and the runtime publish door
 * (Studio, REST `/meta`, MCP) on a `flow` or an `object` write. The judgement
 * is the one judge both doors ask, `judgeApprovalOpeningSync`
 * (`@objectstack/metadata-core`, `approval-opening.ts`), so the author and the
 * first request read the same verdict and the same sentences.
 *
 * Each flow of the stack is judged as the root of an approval, on the object
 * of the record its run is started on, with the flows it calls read from the
 * same stack. A run's object is a fact of how it was started, which the first
 * request reads off the run; at authoring it is read off the definition: the
 * `start` node's `objectName` where the flow declares one, and only where it
 * declares none, the object of each start input that is a record
 * (`variables[].objectName` with `isInput`, #29425), each read as a record the
 * flow can be started on. A flow another one calls is judged through its caller
 * as well, so a gap that only shows from the caller is reported there.
 *
 * What a door does not have in view is not refused here, each a reading
 * pinned by a test:
 *
 *  - **A flow not in the stack.** A `subflow` or a `map` that names a flow the
 *    stack does not hold is not refused (`unreadable_flow` is dropped). At the
 *    runtime door a `flow` write's snapshot holds the written flow alone, so a
 *    gap that shows only across the written flow and a flow it calls, or one
 *    that calls it, is refused by the CLI over the whole stack and at the
 *    first request, not at that write; #35143's gate owns a call to a flow the
 *    deployment does not hold.
 *  - **A node type the spec does not ship.** The pause condition is judged for
 *    the spec's pausing types (`FLOW_PAUSE_CAPABLE_NODE_TYPES`); any other
 *    type, a plugin's included, counts as one that does not pause. The first
 *    request reads the engine's descriptors and judges it.
 *  - **The host.** Whether the host runs a `job` service is a fact of the
 *    deployment, not of what is authored (`no_job_service` is not judged).
 *  - **A flow that declares no object** (no `start` object and no record
 *    input), started by an action or by name on a record: it is judged with no
 *    object for the run's record here (an object a `map` names for its items
 *    is still read), and the first request judges it on the run's record.
 *  - **An object the stack does not hold**, or one that declares no
 *    `closedStates`: nothing is read for it.
 *
 * On an `object` write the runtime door carries the written package's live
 * flows as judged subjects (`subjects: ['flows']`), as it does for
 * `validateReadonlyFlowWrites`, and its differential charges the write only
 * with what it adds: a gap the stored universe already holds is not this
 * write's. In a package publish each draft is judged against the batch's
 * objects, and a live flow the batch redrafts is judged as its draft, at its
 * own write (`objectWriteFlowSubjects` leaves it out of an object write's
 * subjects), so a package that declares `closedStates` and repairs its flow in
 * one publish passes, and one that leaves the live flow as it is is refused.
 */

import {
  judgeApprovalOpeningSync,
  type OpeningCheckSource,
  type OpeningFlowBody,
  type OpeningGap,
} from '@objectstack/metadata-core';
import { FLOW_PAUSE_CAPABLE_NODE_TYPES } from '@objectstack/spec/automation';
import { recordsOf } from './object-graph.js';
import type { UserTextParams } from './finding-user-text.js';

type AnyRec = Record<string, unknown>;

/** The one rule id: a condition of ADR-0162 D5 an approval in the stack does not meet. */
export const APPROVAL_CLOSED_STATE_GAP = 'approval-closed-state-gap';

export interface ApprovalClosedStateFinding {
  severity: 'error';
  rule: string;
  /** e.g. `flow "deal_approval"`. */
  where: string;
  /** e.g. `flows[2]`, the flow the gap is in. */
  path: string;
  message: string;
  hint: string;
  /** The gap's `kind` and its names (flow, step, node, object, field, value, …), for the user sentence. */
  userTextParams: UserTextParams;
}

/** The gap kinds an authoring door does not judge (see the module header). */
const NOT_AT_AUTHORING: ReadonlySet<OpeningGap['kind']> = new Set(['unreadable_flow', 'no_job_service']);

const PAUSING: ReadonlySet<string> = new Set(FLOW_PAUSE_CAPABLE_NODE_TYPES);

/** The developer-facing sentence of each gap kind (the first request's `en` sentence). */
const MESSAGE: Readonly<Record<Exclude<OpeningGap['kind'], 'unreadable_flow' | 'no_job_service'>, (g: AnyRec) => string>> = {
  no_pending_option: (g) => `Field ${g.field} of ${g.object} (step ${g.step} of flow ${g.flow}) does not declare the value pending; add it to the field's options.`,
  closes_in_flight: (g) => `${g.object} closes on ${g.value} of field ${g.field} (step ${g.step} of flow ${g.flow}), a status of an approval in progress; remove ${g.value} from the object's closedStates.`,
  state_machine_no_pending: (g) => `The state_machine rule ${g.rule} on field ${g.field} of ${g.object} (step ${g.step} of flow ${g.flow}) declares the moves out of ${g.value} without pending; add pending to them.`,
  readonly_when: (g) => `Field ${g.field} of ${g.object} (step ${g.step} of flow ${g.flow}) carries a readonlyWhen; remove it.`,
  option_visible_when: (g) => `The option ${g.value} of field ${g.field} of ${g.object} (step ${g.step} of flow ${g.flow}) carries a visibleWhen; remove it.`,
  other_field: (g) => `Step ${g.step} of flow ${g.flow} can act on ${g.object} but mirrors onto field ${g.other}; every step that can act on ${g.object} must mirror onto ${g.field}.`,
  no_field: (g) => `Step ${g.step} of flow ${g.flow} can act on ${g.object} but names no approval status field; every step that can act on ${g.object} must mirror onto ${g.field}.`,
  pause_between_steps: (g) => `Node ${g.node} (${g.type}) of flow ${g.flow} can pause the run between two approval steps of ${g.object}; move it before the first step or after the last.`,
  map_with_approval: (g) => `The map node ${g.node} of flow ${g.flow} runs an approval step for each item, and the node does not show that no item is a record; an approval of another record would hold ${g.object} between two steps.`,
};

const HINT =
  'An approval on an object that declares closedStates must be able to show itself in progress on the field the '
  + 'object closes on (ADR-0162 D5): fix the flow or the object as the sentence says. The approval\'s first request '
  + 'judges the same conditions on the record its run is started on.';

/**
 * The objects a flow's run can be started on a record of, read off its
 * definition: its `start` node's `objectName` where it declares one; only
 * where it declares none, the object of each start input that is a record
 * (`variables[].objectName` with `isInput`, #29425). A record input beside a
 * declared start object is a record the run reads, not the run's own: the
 * first request judges on the run's object alone.
 */
export function approvalRootObjectsOf(flow: AnyRec): string[] {
  const out = new Set<string>();
  for (const node of recordsOf(flow.nodes)) {
    if (node.type !== 'start') continue;
    const object = (node.config as AnyRec | undefined)?.objectName;
    if (typeof object === 'string' && object) out.add(object);
  }
  if (out.size > 0) return [...out].sort();
  for (const v of recordsOf(flow.variables)) {
    if (v.isInput === true && typeof v.objectName === 'string' && v.objectName) out.add(v.objectName);
  }
  return [...out].sort();
}

/** Judge every approval the stack holds whole enough to judge (see the module header). */
export function validateApprovalClosedStates(stack: AnyRec): ApprovalClosedStateFinding[] {
  const objects = recordsOf(stack.objects);
  const byObject = new Map<string, AnyRec>();
  for (const o of objects) if (typeof o.name === 'string') byObject.set(o.name, o);
  // Nothing is read in a stack where no object declares the key.
  if (![...byObject.values()].some((o) => o.closedStates != null)) return [];

  const flows = recordsOf(stack.flows);
  const flowIndex = new Map<string, number>();
  flows.forEach((f, i) => { if (typeof f.name === 'string' && !flowIndex.has(f.name)) flowIndex.set(f.name, i); });
  const bodyOf = (f: AnyRec): OpeningFlowBody => f as unknown as OpeningFlowBody;

  const source: OpeningCheckSource = {
    objectSchema: (name) => byObject.get(name),
    calleeFlow: (name) => {
      const i = flowIndex.get(name);
      return i === undefined ? null : { key: name, body: bodyOf(flows[i]!) };
    },
    nodeDescriptor: (type) => ({ supportsPause: PAUSING.has(type) }),
    hostRunsReconciler: true,
  };

  const findings: ApprovalClosedStateFinding[] = [];
  const seen = new Set<string>();
  flows.forEach((flow, i) => {
    const name = typeof flow.name === 'string' ? flow.name : `#${i}`;
    const roots = approvalRootObjectsOf(flow);
    for (const rootObject of roots.length > 0 ? roots : [null]) {
      const judgement = judgeApprovalOpeningSync(
        { rootFlow: { key: name, body: bodyOf(flow) }, rootFlowName: name, rootObject },
        source,
      );
      for (const gap of judgement.gaps) {
        if (NOT_AT_AUTHORING.has(gap.kind)) continue;
        const key = JSON.stringify(gap);
        if (seen.has(key)) continue;
        seen.add(key);
        const g = gap as unknown as AnyRec;
        const at = typeof g.flow === 'string' ? g.flow : name;
        const index = flowIndex.get(at) ?? i;
        const params: Record<string, string> = {};
        for (const [k, v] of Object.entries(g)) if (typeof v === 'string') params[k] = v;
        findings.push({
          severity: 'error',
          rule: APPROVAL_CLOSED_STATE_GAP,
          where: `flow "${at}"`,
          path: `flows[${index}]`,
          message: MESSAGE[gap.kind as keyof typeof MESSAGE](g),
          hint: HINT,
          userTextParams: params,
        });
      }
    }
  });
  return findings;
}
