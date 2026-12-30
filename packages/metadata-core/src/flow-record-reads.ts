// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record reads a flow's own definition declares for its inputs: which
 * input the flow reads as the id of a row, of which object, and where in the
 * input's value the id stands.
 *
 * Three readers ask it, so that they cannot disagree:
 *
 *  - the doors that start a flow by name (`flowDeclaredRecordReads`,
 *    `@objectstack/runtime`), of the values a caller sends;
 *  - the `subflow` and `map` steps (`handed-on-record-ids.ts`,
 *    `@objectstack/service-automation`), of the values they hand to the flow
 *    they call;
 *  - authoring (`@objectstack/lint`), which warns where a flow shows no object.
 *
 * ## What is a read
 *
 * An input is a variable the flow declares `isInput`. The definition reads one
 * as a record id of a FIXED object in these places, in every region of the flow
 * (`collectFlowGraphs`):
 *
 *  - the input's own declaration, `objectName` on the variable: one id of that
 *    object, whatever the rest of the definition does with it. It is added to
 *    the reads below, never in place of them;
 *  - a `get_record`, `update_record` or `delete_record` step with a literal
 *    `objectName`: its `filter.id`, `filter.id.$eq` or `filter.id.$in`;
 *  - a `screen` step with a literal `objectName`: its `recordId`;
 *  - a `screen` step's `type: 'lookup'` field of an input's own name, read from
 *    the field's `reference` object ({@link FlowRecordRead.screenField});
 *  - a `map` step with an `itemObject`: the `id` of each item of its
 *    `collection`;
 *  - a `subflow` or `map` step with a literal `flowName`: what the called flow
 *    reads of the input it is handed, {@link MAX_CALL_DEPTH} levels deep, never
 *    re-entering a flow already on the way.
 *
 * ## Where the value stands
 *
 * A slot is followed where its whole CEL source names one place: a name, its
 * members and its list items (`doc`, `order.ref`, `rows[0].id`, `rows[i].id`).
 * A name a `loop` or a `map` binds stands for each item of the list it walks.
 * Anything computed is not followed: the definition does not say which object
 * such a value addresses.
 */

import { collectFlowGraphs, type FlowParsed } from '@objectstack/spec/automation';

/** How deep the reads of called flows are followed. */
export const MAX_CALL_DEPTH = 8;
/** The longest place followed inside a value; a `loop` over its own item would otherwise never end. */
const MAX_PATH = 16;

/** The CRUD steps that address existing rows through `config.filter`. */
const ROW_ADDRESSING_TYPES: ReadonlySet<string> = new Set(['get_record', 'update_record', 'delete_record']);

/** The whole of a CEL source that names one place: a name, then members, quoted keys and indexes. */
const PLACE = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*|\["[^"\\]*"\]|\['[^'\\]*'\]|\[\s*(?:\d+|[A-Za-z_][A-Za-z0-9_]*)\s*\])*$/;
/** One part of a {@link PLACE}. */
const PLACE_PART = /\["([^"]*)"\]|\['([^']*)'\]|\[\s*(\d+)\s*\]|\[\s*([A-Za-z_][A-Za-z0-9_]*)\s*\]|([A-Za-z_][A-Za-z0-9_]*)/g;

/** A place inside a value: a member's key or an item's index, or `null` for each item. */
export type FlowValuePath = ReadonlyArray<string | null>;

/** One read of an input as a record id. */
export interface FlowRecordRead {
  /** The input whose value holds the id. */
  readonly input: string;
  /** Where in the input's value the id stands; empty for the value itself. */
  readonly path: FlowValuePath;
  /** The object the id is a row of. */
  readonly object: string;
  /** Whether the flow that reads it, this one or one it calls, runs as the system. */
  readonly bySystem: boolean;
  /** `true` where what reads the id is a screen's `lookup` field: it holds for a value that answers the screen. */
  readonly screenField?: true;
  /**
   * `true` where the read is not the input as it is, or one item of it handed
   * to a `map`'s flow: a member, an item of a `loop`, a name that is bound
   * again. The doors that start a flow by name do not ask about these.
   */
  readonly inside?: true;
}

/** A flow the walk reads, by a key that tells it from every other flow. */
export interface FlowToRead {
  readonly key: string;
  readonly flow: unknown;
}

/** What the walk asks of its driver: the flow a call by `name` from the flow `caller` reaches. */
export interface FlowCallRead {
  readonly name: string;
  readonly caller: string;
  /** `true` where every value the call hands on is one the start doors do not ask about ({@link FlowRecordRead.inside}). */
  readonly inside?: true;
}

/** A plain object, or `undefined`. */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

/** A non-empty literal text at `key`. */
function literalText(config: Record<string, unknown>, key: string): string | undefined {
  const value = config[key];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function celSource(slot: unknown): string | undefined {
  const { dialect, source } = recordOf(slot) ?? {};
  return dialect === 'cel' && typeof source === 'string' ? source.trim() : undefined;
}

/** The parts of the place a slot's whole source names, `vars.` left out, or `undefined` for anything computed. */
export function placeOfSlot(slot: unknown): FlowValuePath | undefined {
  const source = celSource(slot);
  if (source === undefined || !PLACE.test(source)) return undefined;
  const parts = Array.from(source.matchAll(PLACE_PART), (part) => (part[4] !== undefined ? null : part[1] ?? part[2] ?? part[3] ?? part[5]!));
  if (parts.length > 1 && parts[0] === 'vars') parts.shift();
  return parts;
}

/**
 * The variable a value slot hands on unchanged, or `undefined`: a CEL value
 * envelope whose whole source is one variable name, bare or through `vars`.
 * Anything computed (a call, an operator, a literal, a list index) is not a
 * hand-off, so it is not read as one.
 *
 * A name may have several parts, joined here by dots: `ask.doc` is the value
 * the step `ask` holds under `doc`, and `vars["wait-1"].doc` is the one of a
 * step whose id is no CEL name. Whether such a name is a variable, or only a
 * member of one, is the caller's to know: a flow input `ask` is not `ask.doc`.
 */
export function handedOnVariable(slot: unknown): string | undefined {
  const source = celSource(slot);
  const parts = placeOfSlot(slot);
  if (source === undefined || parts === undefined || parts.includes(null) || /\[\s*\d/.test(source)) return undefined;
  // A name of one part is handed on in its plain spelling alone.
  return parts.length === 1 && source.includes('[') ? undefined : parts.join('.');
}

/** Where the value of a slot comes from: a place in an input. */
interface Origin {
  input: string;
  path: FlowValuePath;
  inside: boolean;
}

/** What the names of one flow hold: its inputs, and the names its `loop` and `map` steps bind. */
class FlowNames {
  readonly inputs = new Set<string>();
  /** The names a `loop` or a `map` binds. */
  private readonly rebound = new Set<string>();
  /** For each such name, the list items it stands for. */
  private readonly items = new Map<string, Origin[]>();

  constructor(flow: FlowParsed, nodes: ReadonlyArray<{ type: string; config: Record<string, unknown> }>) {
    for (const variable of Array.isArray(flow.variables) ? flow.variables : []) {
      if (variable?.isInput === true && typeof variable.name === 'string') this.inputs.add(variable.name);
    }
    const lists: Array<{ item: string; collection: unknown }> = [];
    for (const { type, config } of nodes) {
      if (type !== 'loop' && type !== 'map') continue;
      const item = literalText(config, 'iteratorVariable') ?? (type === 'map' ? 'item' : undefined);
      const index = literalText(config, 'indexVariable');
      if (index !== undefined) this.rebound.add(index);
      if (item === undefined) continue;
      this.rebound.add(item);
      lists.push({ item, collection: config.collection });
    }
    // A list may be the item of a list bound further on in the walk, so each
    // pass can place one more; none is left after as many passes as lists.
    for (let pass = 0; pass < lists.length; pass += 1) {
      let placed = false;
      for (const { item, collection } of lists) {
        for (const of of this.originsOf(collection)) {
          if (of.path.length >= MAX_PATH) continue;
          placed = this.bind(item, { input: of.input, path: [...of.path, null], inside: true }) || placed;
        }
      }
      if (!placed) break;
    }
  }

  private bind(name: string, origin: Origin): boolean {
    const held = this.items.get(name) ?? [];
    if (held.some((other) => samePlace(other, origin))) return false;
    this.items.set(name, [...held, origin]);
    return true;
  }

  /** The places in this flow's inputs a slot's value may come from. */
  originsOf(slot: unknown): Origin[] {
    const parts = placeOfSlot(slot);
    if (parts === undefined) return [];
    const plain = handedOnVariable(slot) !== undefined;
    for (let length = parts.length; length > 0; length -= 1) {
      const head = parts.slice(0, length);
      if (head.includes(null)) continue;
      const name = head.join('.');
      const rest = parts.slice(length);
      const from: Origin[] = (this.items.get(name) ?? []).map((item) => ({ ...item, path: [...item.path, ...rest] }));
      if (this.inputs.has(name)) from.unshift({ input: name, path: rest, inside: rest.length > 0 || !plain || this.rebound.has(name) });
      if (from.length > 0) return from;
      // A name bound to a list the walk cannot place is not a member of a shorter name.
      if (this.rebound.has(name)) return [];
    }
    return [];
  }
}

const samePlace = (a: { input: string; path: FlowValuePath }, b: { input: string; path: FlowValuePath }): boolean =>
  a.input === b.input && JSON.stringify(a.path) === JSON.stringify(b.path);

/**
 * The record reads of `root`'s inputs. A generator that yields each called flow
 * it needs and is resumed with it, or with `null` where it cannot be read, so a
 * driver that awaits its reads and one that does not walk one copy.
 */
export function* flowRecordReadsWalk(root: FlowToRead): Generator<FlowCallRead, FlowRecordRead[], FlowToRead | null> {
  return yield* readsOf(root, new Set(), 0);
}

/** {@link flowRecordReadsWalk} for a driver that has every flow at hand. */
export function flowRecordReads(root: FlowToRead, callee: (call: FlowCallRead) => FlowToRead | null): FlowRecordRead[] {
  const walk = flowRecordReadsWalk(root);
  let step = walk.next();
  while (!step.done) step = walk.next(callee(step.value));
  return step.value;
}

function* readsOf(self: FlowToRead, onWay: Set<string>, depth: number): Generator<FlowCallRead, FlowRecordRead[], FlowToRead | null> {
  const flow = self.flow as FlowParsed | null | undefined;
  if (!flow || typeof flow !== 'object' || onWay.has(self.key)) return [];
  const nodes = collectFlowGraphs(flow).flatMap((graph) => graph.nodes.flatMap((node) => {
    const config = recordOf(node.config);
    return config ? [{ type: String(node.type), config }] : [];
  }));
  const names = new FlowNames(flow, nodes);
  if (names.inputs.size === 0) return [];
  const bySystem = flow.runAs === 'system';
  const reads: FlowRecordRead[] = [];
  const add = (read: FlowRecordRead): void => {
    if (!reads.some((held) => samePlace(held, read) && held.object === read.object && held.bySystem === read.bySystem
      && held.screenField === read.screenField && held.inside === read.inside)) reads.push(read);
  };
  const addSlot = (slot: unknown, object: string, tail: FlowValuePath = [], insideTail = false): void => {
    for (const { input, path, inside } of names.originsOf(slot)) {
      add({ input, path: [...path, ...tail], object, bySystem, ...(inside || insideTail ? { inside: true } : {}) });
    }
  };

  for (const variable of flow.variables ?? []) {
    if (variable && names.inputs.has(variable.name) && typeof variable.objectName === 'string' && variable.objectName !== '') {
      add({ input: variable.name, path: [], object: variable.objectName, bySystem });
    }
  }
  onWay.add(self.key);
  try {
    for (const { type, config } of nodes) {
      const object = literalText(config, 'objectName');
      if (ROW_ADDRESSING_TYPES.has(type)) {
        const id = recordOf(config.filter)?.id;
        if (object === undefined || id === undefined) continue;
        addSlot(id, object);
        addSlot(recordOf(id)?.$eq, object);
        addSlot(recordOf(id)?.$in, object, [null]);
      } else if (type === 'screen') {
        if (object !== undefined) {
          addSlot(config.recordId, object);
          continue;
        }
        for (const raw of Array.isArray(config.fields) ? config.fields : []) {
          const field = recordOf(raw);
          const name = field?.type === 'lookup' ? literalText(field, 'name') : undefined;
          const reference = field && literalText(field, 'reference');
          if (name !== undefined && reference !== undefined && names.inputs.has(name)) {
            add({ input: name, path: [], object: reference, bySystem, screenField: true });
          }
        }
      } else if (type === 'subflow' || type === 'map') {
        const itemObject = type === 'map' ? literalText(config, 'itemObject') : undefined;
        if (itemObject !== undefined) addSlot(config.collection, itemObject, [null, 'id'], true);
        const name = literalText(config, 'flowName');
        const handed = recordOf(config.input);
        if (name === undefined || handed === undefined || depth + 1 > MAX_CALL_DEPTH) continue;
        const item = type === 'map' ? literalText(config, 'iteratorVariable') ?? 'item' : undefined;
        const carried = Object.entries(handed).flatMap(([calleeInput, slot]) =>
          handedOn(names, slot, item, config.collection).map((origin) => ({ calleeInput, ...origin })));
        if (carried.length === 0) continue;
        const called = yield { name, caller: self.key, ...(carried.every((origin) => origin.inside) ? { inside: true } : {}) };
        if (!called) continue;
        const calledReads = yield* readsOf(called, onWay, depth + 1);
        for (const { calleeInput, input, path, inside } of carried) {
          for (const read of calledReads) {
            if (read.input !== calleeInput) continue;
            const { inside: readInside, ...rest } = read;
            // A list handed on per item is a list of lists.
            const deep = inside || readInside === true || (path.length > 0 && read.path.length > 0);
            add({ ...rest, input, path: [...path, ...read.path], ...(deep ? { inside: true } : {}) });
          }
        }
      }
    }
  } finally {
    onWay.delete(self.key);
  }
  return reads;
}

/**
 * What a call's slot hands on. The item of this `map`'s own list, when the list
 * is an input as it is, is the one item the start doors ask about.
 */
function handedOn(names: FlowNames, slot: unknown, item: string | undefined, collection: unknown): Origin[] {
  const origins = names.originsOf(slot);
  if (item === undefined || handedOnVariable(slot) !== item) return origins;
  const lists = names.originsOf(collection).filter((list) => !list.inside);
  return origins.map((origin) =>
    (lists.some((list) => samePlace(origin, { input: list.input, path: [null] })) ? { ...origin, inside: false } : origin));
}

/**
 * `value` with what stands at `path` replaced by what `visit` answers, and
 * whatever holds it copied. A place that is not there is left out: it names
 * nothing. `null` in the path is each item of a list, or each member of a map.
 */
export function mapPlaces(value: unknown, path: FlowValuePath, visit: (at: unknown) => unknown): unknown {
  if (path.length === 0) return visit(value);
  const [key, ...rest] = path as [string | null, ...Array<string | null>];
  // One value where a list is read is a list of one.
  if (value === null || typeof value !== 'object') return key === null && rest.length === 0 ? visit(value) : value;
  if (key === null) {
    if (Array.isArray(value)) return value.map((entry) => mapPlaces(entry, rest, visit));
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, mapPlaces(entry, rest, visit)]));
  }
  if (!Object.prototype.hasOwnProperty.call(value, key)) return value;
  const next = mapPlaces((value as Record<string, unknown>)[key], rest, visit);
  if (next === (value as Record<string, unknown>)[key]) return value;
  if (Array.isArray(value)) return value.map((entry, index) => (String(index) === key ? next : entry));
  return { ...value, [key]: next };
}
