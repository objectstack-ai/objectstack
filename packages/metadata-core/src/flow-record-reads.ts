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
 *    `objectName`: its `filter.id`, `filter.id.$eq` or `filter.id.$in`, the
 *    entries of a list written out there, and the same inside an `$and` or an
 *    `$or` of the filter ({@link rowIdSlots});
 *  - a `screen` step with a literal `objectName`: its `recordId`;
 *  - a `screen` step's `type: 'lookup'` field of an input's own name, read from
 *    the field's `reference` object ({@link FlowRecordRead.screenField});
 *  - a `map` step with an `itemObject`: the `id` of each item of its
 *    `collection`;
 *  - a `subflow` or `map` step with a literal `flowName`: what the called flow
 *    reads of the input it is handed, {@link MAX_CALL_DEPTH} levels deep.
 *
 * ## Where the value stands
 *
 * A slot is followed where its whole CEL source names one place: a name, its
 * members and its list items (`doc`, `order.ref`, `rows[0].id`, `rows[i].id`).
 * A name an `assignment` sets to such a place stands for it, and so does what is
 * set to a variable whose name other names go on from (`x`, beside `x.ref`). A name a `loop` or
 * a `map` binds stands for each item of the list it walks, also where its config
 * writes no name and the engine takes its own ({@link bindingsOf}).
 * It keeps its last item after the loop, so it may stand for an item of every
 * list bound to it, also of one that is a member of such an item; each binding
 * counts once on the way to a place. Where bindings run again on what they bound
 * and go further in each time (`cur = cur.parent` in a loop), the way has no end,
 * which is told as {@link FlowRecordRead.unfollowed}. Anything computed is not followed: the
 * definition does not say which object such a value addresses.
 *
 * ## What it costs
 *
 * Each flow and each step is read once, however the flows call each other.
 * What is bound to ONE name can stand for a number of places that doubles with
 * each of them, and so can the ways to one place. {@link MAX_PLACES},
 * {@link MAX_WAYS} and {@link MAX_READS} bound that in one flow, {@link MAX_WALK_WORK} in all
 * the flows of a walk together, and what is past a bound is told, never dropped:
 * {@link FlowRecordRead.unfollowed}. So is a flow that nests its regions deeper
 * than its steps are listed ({@link hidesSteps}).
 */

import { collectFlowGraphs, type FlowGraph, type FlowParsed } from '@objectstack/spec/automation';

/** How deep the reads of called flows are followed. */
export const MAX_CALL_DEPTH = 8;
/** How many places one bound name is followed to, each counted once, and how many bindings one place is followed through. Four loops that share a name, each over a member of the others' items, come to 65 ways. */
const MAX_PLACES = 128;
/** How many ways to a place are tried in one flow. Eleven variables in a row, each set from the one before by either of two steps, come to 4,094. */
const MAX_WAYS = 4_096;
/** How many parts the name of a variable has, at most, for what it holds to be followed. */
const MAX_NAME_PARTS = 64;
/** How many places inside its inputs one flow is said to read. */
const MAX_READS = 256;
/**
 * How much work one walk does on places inside values, in all the flows it reads
 * together ({@link FlowWalkWork}); past it, what is left is told as unfollowed.
 * None of 74 flows of HotCRM and the example apps comes to any. Eight flows that
 * call each other in a row by 20 steps each, every one with 100 loops and 300
 * reads, come to 905,000.
 */
export const MAX_WALK_WORK = 2_000_000;
/** What one place that is told or joined counts, beside the keys of its path. */
const PLACE_WORK = 10;
/** How deep `collectFlowGraphs` lists the regions of a flow. */
const LISTED_DEPTH = 32;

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
   * again.
   */
  readonly inside?: true;
  /**
   * `true` where the definition reads ids in this input at more places than the
   * walk follows: `path` and `object` are then not the whole answer, and who
   * must not miss a read refuses the value. Always `inside` too.
   */
  readonly unfollowed?: true;
  /** `true` where what is too many are the ways to the places, not the places. */
  readonly ways?: true;
}

/** A flow the walk reads, by a key that tells it from every other flow. */
export interface FlowToRead {
  readonly key: string;
  readonly flow: unknown;
}

/**
 * The work one walk has done: a binding that is tried counts one for each binding
 * on the way to it, a place inside a value that is told, and a read of a called
 * flow that is joined to what it is handed, {@link PLACE_WORK} and one for each
 * key of the path. It never passes {@link MAX_WALK_WORK}. The reads a flow's own
 * steps make of an input as it is are no more than the steps, and not counted.
 */
export interface FlowWalkWork {
  done: number;
  /**
   * `true` for the doors that start a flow, which ask for the reads of an input as
   * it is alone and must not miss one: those are joined without being counted,
   * also past the end of the work.
   */
  readonly asItIsUncounted?: true;
}

/** Counts `more` work, and answers whether it may be done. */
function mayDo(work: FlowWalkWork, more: number): boolean {
  if (work.done >= MAX_WALK_WORK) return false;
  work.done = Math.min(work.done + more, MAX_WALK_WORK);
  return work.done < MAX_WALK_WORK;
}

/** What the walk asks of its driver: the flow a call by `name` from the flow `caller` reaches. */
export interface FlowCallRead {
  readonly name: string;
  readonly caller: string;
  /** `true` where every value the call hands on is marked so ({@link FlowRecordRead.inside}). */
  readonly inside?: true;
}

/** A plain object, or `undefined`. */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function pushTo<K, V>(lists: Map<K, V[]>, key: K, value: V): void {
  const list = lists.get(key);
  if (list) list.push(value);
  else lists.set(key, [value]);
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

/**
 * The slots of a CRUD step's `filter` that hold the id of a row it addresses.
 * `many` is a slot that holds a list of ids. `nested` is an entry of a list
 * written out, or a slot of a filter in `$and` or `$or`: its reads are marked
 * {@link FlowRecordRead.inside}.
 */
export function rowIdSlots(filter: unknown, nested = false): Array<{ slot: unknown; many: boolean; nested: boolean }> {
  const own = recordOf(filter);
  if (own === undefined) return [];
  const id = recordOf(own.id);
  const among = id?.$in;
  return [
    { slot: own.id, many: false, nested },
    { slot: id?.$eq, many: false, nested },
    ...(Array.isArray(among) ? among.map((slot: unknown) => ({ slot, many: false, nested: true })) : [{ slot: among, many: true, nested }]),
    ...[own.$and, own.$or].flatMap((parts) => (Array.isArray(parts) ? parts.flatMap((part) => rowIdSlots(part, true)) : [])),
  ].filter(({ slot }) => slot !== undefined);
}

/** Where the value of a slot comes from: a place in an input. */
interface Origin {
  input: string;
  path: FlowValuePath;
  /** Where in the slot's value the place stands, where it is not the value itself. */
  under?: FlowValuePath;
  inside: boolean;
  /** Some place in the input, past {@link MAX_PLACES} or {@link MAX_WAYS}. */
  unfollowed?: true;
  ways?: true;
}

/**
 * A name a step binds: `to` a place, given by the name it starts with and the
 * rest of it. A `loop` and a `map` bind each item of a list, an `assignment`
 * the value itself.
 */
interface PlacedBinding {
  to: string;
  name: string;
  rest: FlowValuePath;
  step: FlowStep;
  /** `true` where `to` holds what `name` does at some depth past {@link MAX_NAME_PARTS}. */
  past?: true;
}

/** The name `parts` start with, up to the first key that is left open. */
const leadOf = (parts: FlowValuePath): string => (parts.includes(null) ? parts.slice(0, parts.indexOf(null)) : parts).join('.');
/** Whether `parts` start with `start`, where `null` is any key. */
const startsWith = (parts: FlowValuePath, start: FlowValuePath): boolean =>
  start.length <= parts.length && start.every((part, at) => part === null || parts[at] === null || part === parts[at]);
/** Where `tail` goes on inside what stands at `under` in the same value, or `undefined` where it does not. */
const past = (under: FlowValuePath | undefined, tail: FlowValuePath): FlowValuePath | undefined =>
  (under === undefined ? tail : startsWith(tail, under) ? tail.slice(under.length) : undefined);

/** What the names of one flow hold: its inputs, and the names its steps bind. */
class FlowNames {
  readonly inputs = new Set<string>();
  /** The names a `loop` or a `map` binds. */
  private readonly rebound = new Set<string>();
  /** Those of them that no `loop` writes: an input of such a name is still read as it was sent. */
  private readonly unwritten = new Set<string>();
  /** The names an `assignment` sets to a place. */
  private readonly assigned = new Set<string>();
  /** For each name a step binds, the places it stands for. */
  private readonly bound = new Map<string, Origin[]>();
  /** How many parts the longest of these names has. */
  private longest = 0;
  /** The names of several parts, by each start of one. */
  private readonly starts = new Map<string, Array<readonly string[]>>();
  /** `true` where the names are more, or longer, than are followed. */
  tooMany: boolean;

  constructor(flow: FlowParsed, nodes: readonly FlowStep[], private readonly work: FlowWalkWork) {
    for (const variable of Array.isArray(flow.variables) ? flow.variables : []) {
      if (variable?.isInput === true && typeof variable.name === 'string') this.inputs.add(variable.name);
    }
    const steps = nodes.flatMap((step) => bindingsOf(step).map((binding) => ({ ...binding, step })));
    for (const { to, slot, step: { type } } of steps) {
      if (type === 'loop' || type === 'map') this.rebound.add(to);
      else if (placeOfSlot(slot) !== undefined) this.assigned.add(to);
    }
    const written = new Set<string>();
    for (const { type, config } of nodes) {
      if (type !== 'loop' && type !== 'map') continue;
      const index = literalText(config, 'indexVariable');
      if (index !== undefined) this.rebound.add(index);
      if (type === 'map') written.add(itemNameOf(config));
      for (const key of ['iteratorVariable', 'indexVariable']) written.add(literalText(config, key) ?? '');
    }
    for (const name of this.rebound) if (!written.has(name)) this.unwritten.add(name);
    const names = new Set([...this.inputs, ...this.rebound, ...this.assigned]);
    for (const name of names) this.longest = Math.max(this.longest, name.split('.').length);
    const bindings: PlacedBinding[] = [];
    this.tooMany = this.longest > MAX_NAME_PARTS || !this.holdMore(names, steps, bindings);
    // By every name, those that are only held so too.
    for (const { to, slot, each, step } of steps) {
      const place = placeOfSlot(slot);
      for (const { name, rest } of [...this.namesIn(place), ...this.namesAt(place)]) bindings.push({ to, name, rest: each ? [...rest, null] : rest, step });
    }
    this.place(bindings);
  }

  /**
   * A variable that is set to one whose name other names go on from holds what
   * those do: after `z = x`, `z.y` is what the variable `x.y` holds. Adds each such
   * name and its binding, and answers `false` where they are too many.
   */
  private holdMore(names: Set<string>, steps: ReadonlyArray<FlowBinding & { step: FlowStep }>, bindings: PlacedBinding[]): boolean {
    const from = new Map<string, Array<FlowBinding & { step: FlowStep; place: FlowValuePath }>>();
    for (const step of steps) {
      const place = placeOfSlot(step.slot);
      if (place && place.length <= MAX_NAME_PARTS) pushTo(from, leadOf(place), { ...step, place });
    }
    for (const name of names) {
      const parts = name.split('.');
      if (parts.length === 1) continue;
      for (let length = 1; length < parts.length; length += 1) {
        const start = parts.slice(0, length).join('.');
        pushTo(this.starts, start, parts);
        for (const { to, place, each, step } of from.get(start) ?? []) {
          if (!mayDo(this.work, 1)) return false;
          const more = parts.slice(place.length);
          if (more.length === 0 || !startsWith(parts, place) || (each && !/^\d+$/.test(more[0]!))) continue;
          if (bindings.length > MAX_WAYS) return false;
          const held = [...to.split('.'), ...(each ? more.slice(1) : more)];
          if (held.length > MAX_NAME_PARTS) {
            bindings.push({ to, name, rest: [], step, past: true });
            continue;
          }
          const own = held.join('.');
          bindings.push({ to: own, name, rest: [], step });
          if (names.has(own)) continue;
          names.add(own);
          this.assigned.add(own);
          this.longest = Math.max(this.longest, held.length);
        }
      }
    }
    return true;
  }

  /** Finds the places each bound name stands for, the bindings of an input first. */
  private place(bindings: readonly PlacedBinding[]): void {
    const over = new Map<string, PlacedBinding[]>();
    for (const binding of bindings) pushTo(over, binding.name, binding);
    const numbers = new Map(bindings.map((binding, at) => [binding, at]));
    const found: Array<{ name: string; origin: Origin; at: Place; by: readonly PlacedBinding[]; way: readonly number[] }> = [];
    /** The places of each name, each once, and the ways to it by the bindings they pass. */
    const places = new Map<string, Map<Place | undefined, Set<string>>>();
    const bind = (binding: PlacedBinding, from: Origin, start: Place, by: readonly PlacedBinding[], passed: readonly number[]): void => {
      const own = places.get(binding.to) ?? places.set(binding.to, new Map<Place | undefined, Set<string>>()).get(binding.to)!;
      const full = binding.past === true || by.length >= MAX_PLACES || (by.length > 0 && own.size >= MAX_PLACES && !own.has(knownIn(start, binding.rest)));
      const ways = from.ways ?? (!from.unfollowed && !full && by.length > 0 && found.length >= MAX_WAYS ? true : undefined);
      if (from.unfollowed || full || ways) {
        const lost = placeIn(inputs.get(from.input)!, ways ? LOST_WAYS : LOST);
        if (own.has(lost)) return;
        own.set(lost, new Set());
        const origin: Origin = { input: from.input, path: [], inside: true, unfollowed: true, ...(ways ? { ways } : {}) };
        pushTo(this.bound, binding.to, origin);
        found.push({ name: binding.to, origin, at: lost, by: [], way: [] });
        return;
      }
      const at = binding.rest.reduce(placeIn, start);
      const way = [...passed, numbers.get(binding)!].sort((a, b) => a - b);
      const key = way.join();
      const known = own.get(at);
      if (known?.has(key)) return;
      const origin: Origin = { input: from.input, path: [...from.path, ...binding.rest], inside: true };
      if (known) known.add(key);
      else {
        own.set(at, new Set([key]));
        pushTo(this.bound, binding.to, origin);
      }
      found.push({ name: binding.to, origin, at, by: [...by, binding], way });
    };
    const inputs = new Map([...this.inputs].map((input): [string, Place] => [input, new Map()]));
    for (const binding of bindings) {
      const at = inputs.get(binding.name);
      if (at) bind(binding, { input: binding.name, path: [], inside: false }, at, [], []);
    }
    for (let next = 0; next < found.length; next += 1) {
      const { name, origin, at, by, way } = found[next]!;
      for (const binding of over.get(name) ?? []) {
        if (!mayDo(this.work, 1 + by.length)) {
          this.tooMany = true;
          return;
        }
        if (!by.includes(binding)) bind(binding, origin, at, by, way);
        else if (runAgain(by.slice(by.indexOf(binding)))) bind(binding, { ...origin, unfollowed: true }, at, by, way);
      }
    }
  }

  /**
   * The names of this flow that `parts` starts with, the longest first. An input
   * and a name a `loop` or a `map` binds is no member of a shorter one; a name an
   * `assignment` sets may be, on a way that does not pass the step.
   */
  private namesIn(parts: FlowValuePath | undefined): Array<{ name: string; rest: FlowValuePath }> {
    const names: Array<{ name: string; rest: FlowValuePath }> = [];
    for (let length = Math.min(parts?.length ?? 0, this.longest); parts && length > 0; length -= 1) {
      const head = parts.slice(0, length);
      if (head.includes(null)) continue;
      const name = head.join('.');
      const own = this.inputs.has(name) || this.rebound.has(name);
      if (own || this.assigned.has(name)) names.push({ name, rest: parts.slice(length) });
      if (own) break;
    }
    return names;
  }

  /** The names of several parts that may go on where `parts` leaves a key open or ends; none past {@link MAX_WALK_WORK}. */
  private startedBy(parts: FlowValuePath): ReadonlyArray<readonly string[]> {
    const names = this.starts.get(leadOf(parts)) ?? [];
    if (names.length === 0 || mayDo(this.work, names.length)) return names;
    this.tooMany = true;
    return [];
  }

  /** The names `parts` starts with at a key it leaves open. */
  private namesAt(parts: FlowValuePath | undefined): Array<{ name: string; rest: FlowValuePath }> {
    if (!parts?.includes(null)) return [];
    return this.startedBy(parts).flatMap((own) => (own.length > parts.indexOf(null) && startsWith(parts, own) ? [{ name: own.join('.'), rest: parts.slice(own.length) }] : []));
  }

  /** The names that go on from `parts`, and where in the value there they stand. */
  private namesUnder(parts: FlowValuePath | undefined): Array<{ name: string; rest: FlowValuePath; under: FlowValuePath }> {
    if (!parts || parts.length > this.longest) return [];
    return this.startedBy(parts).flatMap((own) =>
      (own.length > parts.length && startsWith(own, parts) ? [{ name: own.join('.'), rest: [], under: own.slice(parts.length) }] : []));
  }

  /** The places the name `name` is bound to. Once the work is done, only the items of an input: a `map` may hand those on as they are. */
  private boundTo(name: string, rest: FlowValuePath): readonly Origin[] {
    const all = this.bound.get(name) ?? [];
    if (all.every(({ path }) => mayDo(this.work, PLACE_WORK + path.length + rest.length))) return all;
    this.tooMany = true;
    return rest.length > 0 ? [] : all.filter(({ path }) => path.length === 1 && path[0] === null);
  }

  /** The places in this flow's inputs a slot's value, or something in it, may come from. */
  originsOf(slot: unknown): Origin[] {
    const place = placeOfSlot(slot);
    const held = [...this.namesAt(place), ...this.namesUnder(place)].flatMap(({ name, rest, under }: { name: string; rest: FlowValuePath; under?: FlowValuePath }) => {
      const at = under ? { under } : {};
      const own: Origin[] = this.inputs.has(name) ? [{ input: name, path: rest, inside: true, ...at }] : [];
      return [...own, ...this.boundTo(name, rest).map((from): Origin => ({ ...from, path: from.unfollowed ? [] : [...from.path, ...rest], inside: true, ...at }))];
    });
    return [...this.namesIn(place).flatMap(({ name, rest }) => {
      const origins = this.boundTo(name, rest).map((from): Origin => (from.unfollowed ? from : { ...from, path: [...from.path, ...rest] }));
      if (this.inputs.has(name)) {
        const plain = handedOnVariable(slot) !== undefined;
        origins.unshift({ input: name, path: rest, inside: rest.length > 0 || !plain || (this.rebound.has(name) && !this.unwritten.has(name)) });
      }
      return origins;
    }), ...held];
  }
}

/** A place in the value of an input, by the places its keys lead to: the same place is the same object. */
interface Place extends Map<string | number | symbol | null, Place> {}
/** What stands for the places of an input that were not followed, and for those with too many ways to them. */
const LOST = Symbol('lost');
const LOST_WAYS = Symbol('lost ways');

const placeIn = (place: Place, key: string | number | symbol | null): Place => place.get(key) ?? place.set(key, new Map()).get(key)!;
/** The place `rest` leads to, where one of that kind was met before. */
const knownIn = (place: Place | undefined, rest: FlowValuePath): Place | undefined => {
  for (let at = 0; place && at < rest.length; at += 1) place = place.get(rest[at]!);
  return place;
};

/** What runs the steps in it again: a `loop`, by the name it binds, or a way back in a graph. */
interface Again {
  item?: string;
  loop?: Record<string, unknown>;
}

/** One step of a flow, and what runs it again, the outermost first. */
interface FlowStep {
  type: string;
  config: Record<string, unknown>;
  within: readonly Again[];
}

/**
 * Whether `bindings`, each of which binds what the next one starts from and the
 * last what the first does, can run again on what they bound, further in each
 * time. Not where they bind one name alone and a `loop` between them and what
 * runs them again binds it anew: of two names, the other keeps what it holds.
 */
function runAgain(bindings: readonly PlacedBinding[]): boolean {
  if (bindings.every(({ rest }) => rest.length === 0)) return false;
  const names = new Set(bindings.map(({ to }) => to));
  const own = new Set(bindings.map(({ step }) => step.config));
  const anew = ({ item, loop }: Again): boolean => item !== undefined && names.size === 1 && names.has(item) && !own.has(loop!);
  return bindings[0]!.step.within.some((again) => bindings.every(({ step: { within } }) => {
    const at = within.indexOf(again);
    return at >= 0 && !within.slice(at).some(anew);
  }));
}

/** What runs the nodes of a graph again: one for all nodes that lead to each other by a way back in it. */
function waysBack({ edges }: FlowGraph): ReadonlyMap<string, Again> {
  if (!edges.some(({ type }) => type === 'back')) return new Map();
  const after = new Map<string, string[]>();
  const before = new Map<string, string[]>();
  for (const { source, target } of edges) {
    pushTo(after, source, target);
    pushTo(before, target, source);
  }
  // Each node once, after all it leads to; then, from the last one on, all that lead to it are one group.
  const done: string[] = [];
  const seen = new Set<string>();
  for (const first of after.keys()) {
    if (seen.has(first)) continue;
    seen.add(first);
    const open = [{ id: first, next: 0 }];
    for (let top = open[open.length - 1]; top; top = open[open.length - 1]) {
      const to = after.get(top.id)?.[top.next];
      top.next += 1;
      if (to === undefined) done.push(open.pop()!.id);
      else if (!seen.has(to)) {
        seen.add(to);
        open.push({ id: to, next: 0 });
      }
    }
  }
  const group = new Map<string, Again>();
  for (const last of done.reverse()) {
    if (group.has(last)) continue;
    const again: Again = {};
    group.set(last, again);
    const ids = [last];
    for (const id of ids) for (const from of before.get(id) ?? []) {
      if (group.has(from)) continue;
      group.set(from, again);
      ids.push(from);
    }
  }
  const running = new Set(edges.flatMap(({ source, target, type }) => {
    const again = group.get(source);
    return type === 'back' && again && again === group.get(target) ? [again] : [];
  }));
  return new Map([...group].filter(([, again]) => running.has(again)));
}

/**
 * Whether `flow` has steps that `collectFlowGraphs` does not list, in regions
 * nested deeper than it goes. Whoever asks what a flow does cannot tell then.
 */
export function hidesSteps(flow: unknown): boolean {
  if (!Array.isArray(recordOf(flow)?.nodes)) return false;
  return collectFlowGraphs(flow as FlowParsed).some(({ path, nodes }) => path.filter((part) => part === 'nodes').length >= LISTED_DEPTH
    && nodes.some(({ config }) => Object.values(recordOf(config) ?? {}).flat().some((region) => Array.isArray(recordOf(region)?.nodes))));
}

/** Every step of `flow` that has a config, in every region of it. */
function stepsOf(flow: FlowParsed): FlowStep[] {
  const graphs = collectFlowGraphs(flow);
  /** What runs a node again, by the node. */
  const within = new Map<unknown, readonly Again[]>();
  return graphs.flatMap((graph) => {
    const back = waysBack(graph);
    // The region's place in the flow passes the node that holds it.
    let at: unknown = flow;
    let outer: readonly Again[] = [];
    for (const part of graph.path) {
      at = (at as Record<string | number, unknown> | undefined)?.[part];
      const node = recordOf(at);
      if (node === undefined || !within.has(node)) continue;
      const config = recordOf(node.config);
      outer = node.type === 'loop' && config ? [...within.get(node)!, { item: itemNameOf(config), loop: config }] : within.get(node)!;
    }
    return graph.nodes.flatMap((node): FlowStep[] => {
      const again = back.get(node.id);
      const own = again ? [...outer, again] : outer;
      within.set(node, own);
      const config = recordOf(node.config);
      return config ? [{ type: String(node.type), config, within: own }] : [];
    });
  });
}

/**
 * The name a `loop` or a `map` binds its item to: the one its config writes, or
 * the one the engine takes where it writes none. A registered flow keeps the
 * config as it was written, so whoever reads the config asks here.
 */
export function itemNameOf(config: Readonly<Record<string, unknown>>): string {
  return literalText(config, 'iteratorVariable') ?? 'item';
}

/** A variable a step sets: to the value of `slot`, or to `each` item of it. */
export interface FlowBinding {
  readonly to: string;
  readonly slot: unknown;
  readonly each: boolean;
}

/**
 * The variables a step sets from a value of the flow, by the names the engine
 * gives them at run time, written in the config or not:
 *
 *  - an `assignment`, each name in its `assignments`;
 *  - a `loop` or a `map`, its item ({@link itemNameOf}). A `loop` without a
 *    `body` names its list in plain text, and holds it as `$loopItems`;
 *  - a `try_catch` in a `loop`, the item its error names: `$error.item`, or
 *    under the name its `errorVariable` gives.
 */
function bindingsOf({ type, config, within }: FlowStep): FlowBinding[] {
  if (type === 'assignment') return Object.entries(recordOf(config.assignments) ?? {}).map(([to, slot]) => ({ to, slot, each: false }));
  if (type === 'loop' || type === 'map') {
    const list = type === 'loop' ? literalText(config, 'collection') : undefined;
    return list === undefined
      ? [{ to: itemNameOf(config), slot: config.collection, each: true }]
      : [{ to: '$loopItems', slot: { dialect: 'cel', source: `vars[${JSON.stringify(list)}]` }, each: false }];
  }
  if (type !== 'try_catch') return [];
  const loop = [...within].reverse().find((again) => again.loop !== undefined)?.loop;
  return loop ? [{ to: `${literalText(config, 'errorVariable') ?? '$error'}.item`, slot: loop.collection, each: true }] : [];
}

/** Every variable a step of `flow` sets from a value of the flow, in every region of it that is listed. */
export function flowBindings(flow: unknown): FlowBinding[] {
  return Array.isArray(recordOf(flow)?.nodes) ? stepsOf(flow as FlowParsed).flatMap(bindingsOf) : [];
}

/** One flow, read once: what it reads itself, and what it hands to the flows it calls, in the order of its steps. */
interface FlowOnce {
  steps: Array<FlowRecordRead | { call: FlowCallRead; carried: ReadonlyArray<Origin & { calleeInput: string }>; called?: string }>;
}

/** Reads, each once. */
class Reads {
  readonly held = new Map<string, FlowRecordRead>();
  private inside = 0;

  add(found: FlowRecordRead): void {
    const read: FlowRecordRead = found.inside && !found.unfollowed && this.inside >= MAX_READS ? { ...found, path: [], unfollowed: true } : found;
    const key = JSON.stringify([read.input, read.path, read.object, read.bySystem, read.screenField, read.inside, read.unfollowed, read.ways]);
    if (this.held.has(key)) return;
    this.held.set(key, read);
    if (read.inside) this.inside += 1;
  }

  /** Whether these are the same reads as `other`, in the same order. */
  same(other: Reads | undefined): boolean {
    if (other?.held.size !== this.held.size) return false;
    const keys = other.held.keys();
    for (const key of this.held.keys()) if (key !== keys.next().value) return false;
    return true;
  }
}

/**
 * The record reads of `root`'s inputs. A generator that yields each called flow
 * it needs and is resumed with it, or with `null` where it cannot be read, so a
 * driver that awaits its reads and one that does not walk one copy.
 */
export function* flowRecordReadsWalk(root: FlowToRead, work: FlowWalkWork = { done: 0 }): Generator<FlowCallRead, FlowRecordRead[], FlowToRead | null> {
  // Every flow within reach, each read once, the nearest first.
  const flows = new Map<string, FlowOnce>();
  let level: FlowToRead[] = [root];
  for (let depth = 0; level.length > 0; depth += 1) {
    const next: FlowToRead[] = [];
    for (const { key, flow } of level) {
      if (flows.has(key)) continue;
      const once = readOnce(key, flow, work);
      flows.set(key, once);
      if (depth === MAX_CALL_DEPTH) continue;
      for (const step of once.steps) {
        if (!('call' in step)) continue;
        const called = yield step.call;
        if (!called) continue;
        step.called = called.key;
        next.push(called);
      }
    }
    level = next;
  }
  // What the called flows read, one level of calls further in each round.
  let reads = new Map<string, Reads>();
  /** The flows whose reads the last round changed. */
  let changed = new Set(flows.keys());
  for (let depth = 0; depth <= MAX_CALL_DEPTH; depth += 1) {
    const before = reads;
    const news = changed;
    reads = new Map(before);
    changed = new Set();
    /** What each called flow reads, by its input; `once` is what a door asks once the work is done: one read inside the value, and those of the value itself. */
    const readsBy = new Map<string, Map<string, { all: FlowRecordRead[]; once: FlowRecordRead[] }>>();
    for (const [key, { steps }] of flows) {
      // What it reads is what it was where no flow it calls reads anything new.
      if (depth > 0 && !steps.some((step) => 'call' in step && step.called !== undefined && news.has(step.called))) continue;
      const own = new Reads();
      /** The inputs told as unfollowed since the work is done, each once. */
      const lost = new Set<string>();
      const lose = ({ input }: { input: string }, { object, bySystem }: FlowRecordRead): void => {
        if (lost.has(input)) return;
        lost.add(input);
        own.add({ input, path: [], object, bySystem, inside: true, unfollowed: true });
      };
      for (const step of steps) {
        if (!('call' in step)) {
          if (!step.inside || step.unfollowed || mayDo(work, PLACE_WORK + step.path.length)) own.add(step);
          else lose(step, step);
          continue;
        }
        if (step.called === undefined) continue;
        let byInput = readsBy.get(step.called);
        if (!byInput) {
          readsBy.set(step.called, byInput = new Map());
          for (const read of before.get(step.called)?.held.values() ?? []) {
            const of = byInput.get(read.input) ?? byInput.set(read.input, { all: [], once: [] }).get(read.input)!;
            if (!read.inside || of.all.every((each) => !each.inside)) of.once.push(read);
            of.all.push(read);
          }
        }
        for (const origin of step.carried) {
          const { calleeInput, input, path, under, inside, unfollowed, ways } = origin;
          for (const read of byInput.get(calleeInput)?.[work.done < MAX_WALK_WORK ? 'all' : 'once'] ?? []) {
            const { inside: readInside, unfollowed: readUnfollowed, ways: readWays, ...rest } = read;
            // A list handed on per item is a list of lists.
            const deep = inside || readInside === true || (path.length > 0 && read.path.length > 0);
            if ((deep || !work.asItIsUncounted) && !mayDo(work, PLACE_WORK + path.length + read.path.length)) {
              lose(origin, read);
              // For a door, what is handed on as it is may still be read as it is.
              if (inside || !work.asItIsUncounted) break;
              continue;
            }
            const at = readUnfollowed ? [] : past(under, read.path);
            if (at === undefined) continue;
            const gone = unfollowed || readUnfollowed;
            own.add({ ...rest, input, path: gone ? [] : [...path, ...at], ...(deep ? { inside: true } : {}), ...(gone ? { unfollowed: true } : {}), ...(ways || readWays ? { ways: true } : {}) });
          }
        }
      }
      if (own.same(before.get(key))) continue;
      reads.set(key, own);
      changed.add(key);
    }
    // A round that finds no more leaves nothing for the next one.
    if (changed.size === 0) break;
  }
  return [...reads.get(root.key)?.held.values() ?? []];
}

/** {@link flowRecordReadsWalk} for a driver that has every flow at hand. */
export function flowRecordReads(root: FlowToRead, callee: (call: FlowCallRead) => FlowToRead | null, work?: FlowWalkWork): FlowRecordRead[] {
  const walk = flowRecordReadsWalk(root, work);
  let step = walk.next();
  while (!step.done) step = walk.next(callee(step.value));
  return step.value;
}

function readOnce(key: string, definition: unknown, work: FlowWalkWork): FlowOnce {
  const flow = definition as FlowParsed | null | undefined;
  const steps: FlowOnce['steps'] = [];
  const bySystem = recordOf(flow)?.runAs === 'system';
  if (!flow || typeof flow !== 'object') return { steps };
  const nodes = stepsOf(flow);
  const names = new FlowNames(flow, nodes, work);
  if (names.inputs.size === 0) return { steps };
  const addSlot = (slot: unknown, object: string, tail: FlowValuePath = [], insideTail = false): void => {
    for (const { input, path, under, inside, unfollowed, ways } of names.originsOf(slot)) {
      const rest = past(under, tail);
      if (rest === undefined) continue;
      steps.push({
        input, path: unfollowed ? [] : [...path, ...rest], object, bySystem,
        ...(inside || insideTail ? { inside: true } : {}), ...(unfollowed ? { unfollowed } : {}), ...(ways ? { ways } : {}),
      });
    }
  };

  for (const variable of flow.variables ?? []) {
    if (variable?.isInput === true && names.inputs.has(variable.name) && typeof variable.objectName === 'string' && variable.objectName !== '') {
      steps.push({ input: variable.name, path: [], object: variable.objectName, bySystem });
    }
  }
  /** Each value handed on to an input of a called flow, once. */
  const handedOver = new Set<string>();
  for (const { type, config } of nodes) {
    const object = literalText(config, 'objectName');
    if (ROW_ADDRESSING_TYPES.has(type)) {
      if (object === undefined) continue;
      for (const { slot, many, nested } of rowIdSlots(config.filter)) addSlot(slot, object, many ? [null] : [], nested);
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
          steps.push({ input: name, path: [], object: reference, bySystem, screenField: true });
        }
      }
    } else if (type === 'subflow' || type === 'map') {
      const itemObject = type === 'map' ? literalText(config, 'itemObject') : undefined;
      if (itemObject !== undefined) addSlot(config.collection, itemObject, [null, 'id'], true);
      const name = literalText(config, 'flowName');
      const handed = recordOf(config.input);
      if (name === undefined || handed === undefined) continue;
      const item = type === 'map' ? itemNameOf(config) : undefined;
      const carried = Object.entries(handed).flatMap(([calleeInput, slot]) => {
        // What one step hands on to an input of a flow, another one adds nothing to.
        const place = placeOfSlot(slot);
        const list = item === undefined ? [] : [item, placeOfSlot(config.collection), handedOnVariable(config.collection)];
        const over = JSON.stringify([name, calleeInput, place, handedOnVariable(slot), ...list]);
        if (place === undefined || handedOver.has(over)) return [];
        handedOver.add(over);
        return handedOn(names, slot, item, config.collection).map((origin) => ({ calleeInput, ...origin }));
      });
      if (carried.length === 0) continue;
      steps.push({ call: { name, caller: key, ...(carried.every((origin) => origin.inside) ? { inside: true } : {}) }, carried });
    }
  }
  if (hidesSteps(flow) || names.tooMany) {
    steps.unshift(...[...names.inputs].map((input) => ({ input, path: [], object: '', bySystem, inside: true, unfollowed: true }) as const));
  }
  return { steps };
}

/**
 * What a call's slot hands on. The item of this `map`'s own list, when the list
 * is an input as it is, is not marked `inside`.
 */
function handedOn(names: FlowNames, slot: unknown, item: string | undefined, collection: unknown): Origin[] {
  const origins = names.originsOf(slot);
  if (item === undefined || handedOnVariable(slot) !== item) return origins;
  const lists = new Set(names.originsOf(collection).filter((list) => !list.inside && !list.under).map(({ input }) => input));
  return origins.map((origin) =>
    (!origin.under && origin.path.length === 1 && origin.path[0] === null && lists.has(origin.input) ? { ...origin, inside: false } : origin));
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
