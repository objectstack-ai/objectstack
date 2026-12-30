// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Author-time check of what a `subflow` or a `map` step hands to the flow it
// calls: where the value is a record's id and the called flow runs as the
// system, that flow says which object the record is of.
//
// The rule at run time: a flow works on a row a person sent only if that person
// may read it. The steps ask it of every input the called flow reads as a
// record id, and the called flow's own definition says which those are
// (`flowRecordReads`, `@objectstack/metadata-core`, the walk this rule asks
// too): `objectName` on the input, or a step that reads the input as the id of a
// row of a literal object. This rule asks for the first where neither is there.
//
// ─── What counts as handing on an id ────────────────────────────────────────
//
//   - a slot whose whole source ends in `.id` (`item.id`, `found.id`). Not
//     `current_user.id`, and not the id of the run's own record;
//   - an input the called flow computes a step's `filter.id` from, there or in
//     an `assignment` whose variable the filter names.
//
// Skipped: a called flow this stack does not define (another package's), and
// one that runs as the user together with every flow it calls. A warning: the
// input may hold something that is no record's id.
//
// Wired via REFERENCE_INTEGRITY_RULES, so `os validate`, `os lint`, `os compile`
// and the runtime publish door for a flow all report it.

import { flowRecordReads, placeOfSlot, rowIdSlots } from '@objectstack/metadata-core';

import { walkFlowNodes, flowDisplayLabel, flowNodeLabel, type AnyRec } from './flow-walk.js';
import { recordsOf } from './object-graph.js';
import type { UserTextParams } from './finding-user-text.js';

export interface FlowCalledInputFinding {
  severity: 'warning';
  rule: string;
  /** Human-readable location, e.g. `flow "close_all" › node "Each order"`. */
  where: string;
  /** Config path, e.g. `flows[0].nodes[1].config.input.order`. */
  path: string;
  message: string;
  hint: string;
  /** The names the user sentence interpolates (`validate-flow-called-inputs.user-text.ts`). */
  userTextParams?: UserTextParams;
}

/** A called flow that runs as the system is handed a record's id and shows no object for it. */
export const FLOW_CALLED_INPUT_OBJECT_MISSING = 'flow-called-input-object-missing';

const isRec = (value: unknown): value is AnyRec => !!value && typeof value === 'object' && !Array.isArray(value);
const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);

/** The roots whose `.id` is no value somebody handed the flow. */
const OWN_ROOTS: ReadonlySet<string | null> = new Set(['current_user', 'record', 'previous', 'trigger']);
const ROW_ADDRESSING_TYPES: ReadonlySet<unknown> = new Set(['get_record', 'update_record', 'delete_record']);

const handsOnAnId = (slot: unknown): boolean => {
  const place = placeOfSlot(slot);
  return place !== undefined && place.length > 1 && place[place.length - 1] === 'id' && !OWN_ROOTS.has(place[0]!);
};

/** Whether the source of `slot` names the variable `name`. */
const names = (slot: unknown, name: string): boolean =>
  isRec(slot) && typeof slot.source === 'string' &&
  new RegExp(`(?<![\\w.$"'])(?:vars\\.)?${name.replace(/[^\w]/g, '\\$&')}(?![\\w$])`).test(slot.source);

/** Whether a step of `flow` computes the id of a row from its variable `input`. */
function computesAnIdFrom(flow: AnyRec, input: string): boolean {
  const computed = (slot: unknown): boolean => placeOfSlot(slot) === undefined && names(slot, input);
  const nodes = walkFlowNodes(flow, '').flatMap(({ node }) => (isRec(node.config) ? [{ type: node.type, config: node.config }] : []));
  const set = nodes.flatMap(({ type, config }) =>
    (type === 'assignment' && isRec(config.assignments) ? Object.entries(config.assignments) : []).flatMap(([name, slot]) => (computed(slot) ? [name] : [])));
  return nodes.some(({ type, config }) =>
    ROW_ADDRESSING_TYPES.has(type) && rowIdSlots(config.filter).some(({ slot }) => computed(slot) || set.some((name) => names(slot, name))));
}

/** The flows of the stack, by name, with the names each calls. */
class CalledFlows {
  private readonly byName = new Map<string, AnyRec>();

  constructor(flows: readonly AnyRec[]) {
    for (const flow of flows) {
      const name = textOf(flow.name);
      if (name !== undefined && !this.byName.has(name)) this.byName.set(name, flow);
    }
  }

  get(name: string): AnyRec | undefined {
    return this.byName.get(name);
  }

  /** Whether the flow `name`, or one it calls at any depth, runs as the system. */
  reachesSystem(name: string, seen = new Set<string>()): boolean {
    const flow = this.byName.get(name);
    if (!flow || seen.has(name)) return false;
    seen.add(name);
    return flow.runAs === 'system' || walkFlowNodes(flow, '').some(({ node }) => {
      const called = calledFlowOf(node);
      return called !== undefined && this.reachesSystem(called, seen);
    });
  }

  /** The inputs of the flow `name` whose object its definition shows. */
  inputsWithObject(name: string): ReadonlySet<string> {
    const reads = flowRecordReads({ key: name, flow: this.byName.get(name) }, (call) => {
      const flow = this.byName.get(call.name);
      return flow ? { key: call.name, flow } : null;
    });
    return new Set(reads.filter(({ path }) => path.length === 0).map(({ input }) => input));
  }
}

const isIndex = (part: string | null): boolean => part === null || /^\d+$/.test(part);
/** Where the `id` of an item of a `map` step stands: under the item's name, and at any index of the list it walks. */
const idsOfItems = (config: AnyRec): Array<ReadonlyArray<string | null>> => {
  const list = placeOfSlot(config.collection);
  return [[textOf(config.iteratorVariable) ?? 'item', 'id'], ...(list ? [[...list, null, 'id']] : [])];
};

const calledFlowOf = (node: AnyRec): string | undefined =>
  ((node.type === 'subflow' || node.type === 'map') && isRec(node.config) ? textOf(node.config.flowName) : undefined);

/**
 * Validate the inputs each `subflow` and `map` step hands on. Pure
 * `(stack) => Finding[]` (ADR-0019); safe on pre- or post-parse stacks.
 */
export function validateFlowCalledInputs(stack: AnyRec): FlowCalledInputFinding[] {
  const findings: FlowCalledInputFinding[] = [];
  if (!isRec(stack)) return findings;
  const flows = recordsOf(stack.flows);
  const called = new CalledFlows(flows);

  flows.forEach((flow, flowIndex) => {
    const flowName = textOf(flow.name) ?? `#${flowIndex}`;
    walkFlowNodes(flow, `flows[${flowIndex}]`).forEach(({ node, path, regionTrail }, walkIndex) => {
      const name = calledFlowOf(node);
      const target = name === undefined ? undefined : called.get(name);
      if (name === undefined || !target || !isRec(node.config) || !isRec(node.config.input) || !called.reachesSystem(name)) return;
      const config = node.config;
      const shown = called.inputsWithObject(name);
      // The id of an item of a map that names the object of its items is that object's.
      const items = node.type === 'map' && textOf(config.itemObject) ? idsOfItems(config) : [];
      for (const [input, slot] of Object.entries(config.input as AnyRec)) {
        if (shown.has(input)) continue;
        const place = placeOfSlot(slot);
        if (place && items.some((own) => own.length === place.length && own.every((part, at) => (part === null ? isIndex(place[at]!) : part === place[at])))) continue;
        if (!handsOnAnId(slot) && !computesAnIdFrom(target, input)) continue;
        const nodeName = flowNodeLabel(node, walkIndex);
        findings.push({
          severity: 'warning',
          rule: FLOW_CALLED_INPUT_OBJECT_MISSING,
          where: `flow "${flowName}" › ${regionTrail ? `${regionTrail} › ` : ''}node "${nodeName}"`,
          path: `${path}.config.input.${input}`,
          message:
            `hands a record's id to input '${input}' of flow '${name}', which runs as the system or calls a flow that ` +
            `does, and that flow does not say which object the record is of`,
          hint:
            `Set objectName on the input '${input}' of flow '${name}' to the object of the record, or ignore this if ` +
            `the value is no record's id`,
          userTextParams: {
            flow: flowDisplayLabel(flow, flowIndex),
            node: nodeName,
            input,
            called: textOf(target.label) ?? name,
          },
        });
      }
    });
  });
  return findings;
}
