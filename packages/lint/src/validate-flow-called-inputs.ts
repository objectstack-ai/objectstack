// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Author-time check of what a `subflow` or a `map` step hands to the flow it
// calls: where the value is a record's id and the called flow runs as the
// system, or holds an approval, that flow says which object the record is of.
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
//   - in a `map` without `itemObject`, a slot that is made of an item's `id`
//     (`madeOfItemIds`, the reading the step itself asks), there or in the
//     variables this flow made of it before, at a place the called flow is not
//     seen to read: the step fails there;
//   - an input the called flow computes a step's `filter.id` or a screen's
//     `recordId` from, there or in the variables a step made of it on the way
//     there (an `assignment`, a `loop`, what a step it is handed to answers, a
//     field of a row it is written to), or compares `filter.id` with in a way the
//     walk does not read (`$gte`, `$between`, inside a `$not`).
//
// A second rule says where the called flow reads ids in the input at more places
// than the walk follows (`FlowRecordRead.unfollowed`): the step fails there.
//
// Skipped: a called flow this stack does not define (another package's), and
// one that runs as the user and holds no approval, together with every flow it
// calls. A warning: the
// input may hold something that is no record's id.
//
// Wired via REFERENCE_INTEGRITY_RULES, so `os validate`, `os lint`, `os compile`
// and the runtime publish door for a flow all report it.

import { parseCelToAst } from '@objectstack/formula';
import { flowBindings, flowRecordReads, hidesSteps, itemNameOf, madeOfItemIds, placeOfSlot, rowIdSlots, type FlowValuePath } from '@objectstack/metadata-core';
import { APPROVAL_NODE_TYPE, APPROVAL_REVISE_NODE_TYPE, collectFlowGraphs, flowFilterOperands } from '@objectstack/spec/automation';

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
/** A called flow that runs as the system reads ids in an input at more places than are followed: the step fails. */
export const FLOW_CALLED_INPUT_NOT_FOLLOWED = 'flow-called-input-not-followed';

const isRec = (value: unknown): value is AnyRec => !!value && typeof value === 'object' && !Array.isArray(value);
const textOf = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined);

/** The roots whose `.id` is no value somebody handed the flow. */
const OWN_ROOTS: ReadonlySet<string | null> = new Set(['current_user', 'record', 'previous', 'trigger']);
/** The steps after which a run may go on as another person: whoever decides. */
const DECIDED_TYPES: ReadonlySet<unknown> = new Set([APPROVAL_NODE_TYPE, APPROVAL_REVISE_NODE_TYPE]);
const ROW_ADDRESSING_TYPES: ReadonlySet<unknown> = new Set(['get_record', 'update_record', 'delete_record']);

const handsOnAnId = (slot: unknown): boolean => {
  const place = placeOfSlot(slot);
  return place !== undefined && place.length > 1 && place[place.length - 1] === 'id' && !OWN_ROOTS.has(place[0]!);
};

/** A name in a CEL source, with its members and quoted keys. */
const CHAIN = /(?<![\w.$"'])[A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*|\s*\[\s*(?:"[^"\\]*"|'[^'\\]*')\s*\])*/g;
/** A text of a CEL source; `key` where it is the key of a value. */
const TEXT = /(?<key>[\w)\]]\s*\[\s*)?(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/g;
/** Every variable of the run, where a source reads one by a computed name. */
const ANY = 'vars';
/** The value of a variable with all it holds, which the variables whose names go on from its name are in. */
const whole = (name: string): string => `${name}.*`;
/**
 * The variables the source of `slot` may read. A variable may have a name of
 * several parts, `longest` at most, so each start of a chain is one, and a chain
 * that ends there reads it {@link whole}. A function's name is none.
 */
function namesIn(slot: unknown, longest: number): Set<string> {
  const names = new Set<string>();
  if (!isRec(slot) || typeof slot.source !== 'string') return names;
  for (const { 0: chain, index, input } of slot.source.replace(TEXT, (text, key?: string) => (key === undefined ? '""' : text)).matchAll(CHAIN)) {
    const parts = Array.from(chain.matchAll(/"([^"]*)"|'([^']*)'|\w+/g), (part) => part[1] ?? part[2] ?? part[0]);
    if (parts.length > 1 && parts[0] === 'vars') parts.shift();
    if (/^\s*\(/.test(input.slice(index + chain.length, index + chain.length + 80))) parts.pop();
    for (let count = 1; count <= Math.min(parts.length, longest); count += 1) names.add(parts.slice(0, count).join('.'));
    if (parts.length < longest) names.add(whole(parts.join('.')));
  }
  return names;
}

/** Every node of `flow`, in every region of it that is listed. */
const nodesOf = (flow: AnyRec): Array<{ id: string; type: string; config: AnyRec }> =>
  (Array.isArray(flow.nodes) ? collectFlowGraphs(flow as never) : [])
    .flatMap(({ nodes }) => nodes.flatMap(({ id, type, config }) => (isRec(config) ? [{ id: String(id), type, config }] : [])));

/**
 * The slots of a step that say which row it addresses by its id, or which rows
 * among some: `read` where the walk follows a place written there.
 */
function rowSlotsOf({ type, config }: { type: string; config: AnyRec }): Array<{ slot: unknown; read: boolean }> {
  if (type === 'screen') return textOf(config.objectName) === undefined ? [] : [{ slot: config.recordId, read: true }];
  if (!ROW_ADDRESSING_TYPES.has(type)) return [];
  const read = new Set(rowIdSlots(config.filter).flatMap(({ slot }) => (Array.isArray(slot) ? slot : [slot])));
  return flowFilterOperands(config.filter).flatMap(({ path, value }) => {
    const at = path.findIndex((part) => typeof part !== 'number' && !['$and', '$or', '$not'].includes(part));
    const others = path[at + 1] === '$ne' || path[at + 1] === '$nin';
    return path[at] !== 'id' || (others && !path.includes('$not')) ? [] : [{ slot: value, read: read.has(value) }];
  });
}

/** Every CEL value in a config, at any depth. */
const slotsIn = (value: unknown): unknown[] =>
  (Array.isArray(value) ? value.flatMap(slotsIn) : !isRec(value) ? [] : typeof value.dialect === 'string' ? [value] : Object.values(value).flatMap(slotsIn));

/**
 * What a step answers that may be made of the values it is handed: all of it
 * where it hands them to a flow, a function or a connector, a field of the row
 * where it writes one. By the names later steps read it by: the step's id, and
 * its `outputVariable`.
 */
function answersOf({ id, type, config }: { id: string; type: string; config: AnyRec }): Array<{ to: string; slot: unknown }> {
  const names = [id, ...(textOf(config.outputVariable) === undefined ? [] : [textOf(config.outputVariable)!])];
  if (type === 'create_record' || type === 'update_record') {
    return Object.entries(isRec(config.fields) ? config.fields : {}).flatMap(([field, slot]) =>
      [`${id}.record.${field}`, `${id}.result.${field}`, ...names.slice(1).map((name) => `${name}.${field}`)].map((to) => ({ to, slot })));
  }
  return [config.input, config.inputs].flatMap(slotsIn).flatMap((slot) => names.map((to) => ({ to, slot })));
}

/**
 * Whether a step of `flow` computes the id of a row from its variable `input`, or
 * asks for the row by it in a way the walk does not read:
 * in the slot itself, or in a variable a step made of it on the way there.
 */
function computesAnIdFrom(flow: AnyRec, input: string): boolean {
  const nodes = nodesOf(flow);
  const answers = nodes.flatMap(answersOf);
  const bindings = [...flowBindings(flow).map(({ to, slot }) => ({ to, slot, asItIs: placeOfSlot(slot) !== undefined })), ...answers.map((answer) => ({ ...answer, asItIs: false }))];
  const longest = bindings.reduce((most, { to: name }) => Math.max(most, name.split('.').length), input.split('.').length);
  /** The variables a step sets, by each name it sets them from. */
  const made = new Map<string, Array<{ to: string; asItIs: boolean }>>();
  const add = (from: string, to: string, asItIs: boolean): void => {
    (made.get(from) ?? made.set(from, []).get(from)!).push({ to, asItIs });
  };
  for (const { to, slot, asItIs } of bindings) for (const from of namesIn(slot, longest)) add(from, to, asItIs);
  for (const name of new Set([input, ...bindings.map(({ to }) => to)])) {
    for (let dot = name.indexOf('.'); dot !== -1; dot = name.indexOf('.', dot + 1)) add(name, whole(name.slice(0, dot)), true);
  }
  /** The names that stand for the input or a part of it, and those that hold something computed from it. */
  const same = new Set([input]);
  const computed = new Set<string>([ANY]);
  for (const name of same) for (const { to, asItIs } of made.get(name) ?? []) (asItIs ? same : computed).add(to);
  for (const name of computed) for (const { to } of made.get(name) ?? []) computed.add(to);
  return nodes.some((node) => rowSlotsOf(node).some(({ slot, read }) =>
    [...namesIn(slot, longest)].some((name) => computed.has(name) || (same.has(name) && !(read && placeOfSlot(slot) !== undefined)))));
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
  reachesSystem(name: string): boolean {
    // A flow whose steps are not all listed may.
    return this.reaches(name, (flow) => flow.runAs === 'system' || hidesSteps(flow));
  }

  /** Whether the flow `name`, or one it calls at any depth, may go on as another person than it began. */
  reachesDecision(name: string): boolean {
    return this.reaches(name, (flow) => (Array.isArray(flow.nodes) ? collectFlowGraphs(flow as never) : []).some(({ nodes }) => nodes.some(({ type }) => DECIDED_TYPES.has(type))));
  }

  private reaches(name: string, test: (flow: AnyRec) => boolean): boolean {
    const seen = new Set([name]);
    for (const each of seen) {
      const flow = this.byName.get(each);
      if (!flow) continue;
      if (test(flow)) return true;
      for (const node of nodesOf(flow)) seen.add(calledFlowOf(node) ?? each);
    }
    return false;
  }

  /** The inputs of the flow `name` whose object its definition shows, and those it reads at more places than are followed. */
  inputsOf(name: string): { shown: ReadonlySet<string>; unfollowed: ReadonlySet<string>; reads: ReadonlyArray<{ input: string; path: FlowValuePath }> } {
    const reads = flowRecordReads({ key: name, flow: this.byName.get(name) }, (call) => {
      const flow = this.byName.get(call.name);
      return flow ? { key: call.name, flow } : null;
    });
    return {
      shown: new Set(reads.filter(({ path, unfollowed }) => path.length === 0 && !unfollowed).map(({ input }) => input)),
      unfollowed: new Set(reads.filter(({ unfollowed }) => unfollowed).map(({ input }) => input)),
      reads,
    };
  }
}

/** Whether `path` is the place `at`, or holds it. */
const isPlaceOf = (path: FlowValuePath, at: FlowValuePath): boolean =>
  path.length <= at.length && path.every((part, index) => part === null || at[index] === null || part === at[index]);
const isIndex = (part: string | null): boolean => part === null || /^\d+$/.test(part);
/** Where the `id` of an item of a `map` step stands: under the item's name, and at any index of the list it walks. */
const idsOfItems = (config: AnyRec): Array<ReadonlyArray<string | null>> => {
  const list = placeOfSlot(config.collection);
  return [[itemNameOf(config), 'id'], ...(list ? [[...list, null, 'id']] : [])];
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
    walkFlowNodes(flow, `flows[${flowIndex}]`, Number.POSITIVE_INFINITY).forEach(({ node, path, regionTrail }, walkIndex) => {
      const name = calledFlowOf(node);
      const target = name === undefined ? undefined : called.get(name);
      if (name === undefined || !target || !isRec(node.config) || !isRec(node.config.input)) return;
      const system = called.reachesSystem(name);
      if (!system && !called.reachesDecision(name)) return;
      const config = node.config;
      const { shown, unfollowed, reads } = called.inputsOf(name);
      // The id of an item of a map that names the object of its items is that object's.
      const items = node.type === 'map' && textOf(config.itemObject) ? idsOfItems(config) : [];
      const madeOf = system && node.type === 'map' && !textOf(config.itemObject) ? madeOfItemIds(flow, config, parseCelToAst) : undefined;
      for (const [input, slot] of Object.entries(config.input as AnyRec)) {
        const nodeName = flowNodeLabel(node, walkIndex);
        const at = {
          severity: 'warning' as const,
          where: `flow "${flowName}" › ${regionTrail ? `${regionTrail} › ` : ''}node "${nodeName}"`,
          path: `${path}.config.input.${input}`,
          userTextParams: { flow: flowDisplayLabel(flow, flowIndex), node: nodeName, input, called: textOf(target.label) ?? name },
        };
        if (unfollowed.has(input)) {
          findings.push({
            ...at,
            rule: FLOW_CALLED_INPUT_NOT_FOLLOWED,
            message:
              `hands input '${input}' to flow '${name}', which ${system ? 'runs as the system' : 'holds an approval'} or calls a flow that does, and that ` +
              `flow reads the ids of records in the input at more places, or comes to them in more ways, than can be ` +
              `checked, so the step fails`,
            hint:
              `In flow '${name}', and in the flows it calls, give each loop an iteratorVariable of its own, set no ` +
              `variable to a member of itself in a loop, set one variable from another in fewer steps, nest loops ` +
              `less deep, and split a very large flow`,
          });
          continue;
        }
        if (shown.has(input)) continue;
        const place = placeOfSlot(slot);
        if (place && items.some((own) => own.length === place.length && own.every((part, at) => (part === null ? isIndex(place[at]!) : part === place[at])))) continue;
        // What the step makes of an item's id, at a place the called flow is not seen to read.
        const made = madeOf?.(slot)?.places.some((at) => !reads.some((read) => read.input === input && isPlaceOf(read.path, at)));
        if (!made && !handsOnAnId(slot) && !computesAnIdFrom(target, input)) continue;
        findings.push({
          ...at,
          rule: FLOW_CALLED_INPUT_OBJECT_MISSING,
          message:
            `hands a record's id, or a value made of one, to input '${input}' of flow '${name}', which ${system ? 'runs as the system' : 'holds an approval'} or calls a flow that ` +
            `does, and that flow does not say which object the record is of`,
          hint: made
            ? `Set objectName on the input '${input}' of flow '${name}', or itemObject on this step, to the object of ` +
              `the record: the step hands on an item's id, or a value made of one, and fails without either`
            : `Set objectName on the input '${input}' of flow '${name}' to the object of the record, or ignore this if ` +
              `the value is no record's id`,
        });
      }
    });
  });
  return findings;
}
