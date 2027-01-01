// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a `map` step hands on that is made of its items' own `id`, told from the
 * definition of the flow the step is in: in the slot itself, or in the variables
 * an `assignment` or a `loop` of that flow made of the same list.
 *
 * Two readers ask it: the `map` step (`handed-on-item-ids.ts`,
 * `@objectstack/service-automation`), and authoring (`@objectstack/lint`).
 *
 * ## How it is told
 *
 * For each variable, the PLACES in its value that hold an `id` or something made
 * of one: `items` holds one at `[each].id`, `items.map(q, int(q.id))` at
 * `[each]`, `items.map(q, q.amount)` and `items.size()` nowhere. First back from
 * the list the step walks, to every variable its items come from; then forward
 * through every source of the flow, until no variable holds more.
 *
 *  - A conversion, a calculation, the length of an `id` and a choice made by one
 *    are made of it. The number of items is not, nor is what another member
 *    holds, nor whether an `id` is there at all.
 *  - A list filtered by an `id` is that list. A list written out in the source
 *    and filtered by one is a choice made by it.
 *  - What cannot be told counts as made of an `id`: a source that does not parse,
 *    an operation that is not known here, more places than are kept, and every
 *    variable of a flow whose steps are not all listed ({@link hidesSteps}) or
 *    that takes more work than {@link MAX_ITEM_ID_WORK}.
 *  - The order of the steps is not looked at: a variable holds what any step sets
 *    it to. What a `script`, a connector or a called flow answers is not followed.
 */

import { flowBindings, hidesSteps, itemNameOf, type FlowValuePath } from './flow-record-reads.js';

/** `parseCelToAst` of `@objectstack/formula`, which this package does not depend on. */
export type CelSourceParser = (source: string) => unknown;

/** What a slot hands on that is made of an item's `id`. */
export interface MadeOfItemIds {
  /** Where in the slot's value it stands; an empty path is the whole value. */
  readonly places: readonly FlowValuePath[];
  /** The variable the slot reads it from, where that is not the item itself. */
  readonly via?: string;
}

/** How many places of one value are kept; past that the whole value counts. How many parts the name of a variable has. */
const MAX_KEPT = 32;
/**
 * How many variables are looked at to tell what those of one flow hold, each time
 * one is; past it every variable counts as made of an `id`. A flow that sets 5,000
 * variables, each from the one before, comes to 10,000, and one that sets 60
 * variables from each other in every way to 5,600.
 */
export const MAX_ITEM_ID_WORK = 200_000;

/** The places in a value that hold something made of an `id`, each by its spelling. */
type Places = ReadonlyMap<string, FlowValuePath>;
const NONE: Places = new Map();
const WHOLE: Places = new Map([['[]', []]]);

function placesOf(paths: Iterable<FlowValuePath>): Places {
  const kept = new Map<string, FlowValuePath>();
  for (const path of paths) {
    if (path.length === 0) return WHOLE;
    kept.set(JSON.stringify(path), path);
    if (kept.size > MAX_KEPT) return WHOLE;
  }
  return kept;
}
const union = (all: readonly Places[]): Places => {
  const held = all.filter(({ size }) => size > 0);
  return held.length < 2 ? held[0] ?? NONE : placesOf(held.flatMap((each) => [...each.values()]));
};
const wholeIf = (made: boolean): Places => (made ? WHOLE : NONE);
const sameKey = (a: string | null, b: string | null): boolean => a === null || b === null || a === b;
/** What `value` holds under `key`; `null` for any. */
const under = (value: Places, key: string | null): Places =>
  placesOf([...value.values()].flatMap((path) => (path.length === 0 ? [path] : sameKey(path[0]!, key) ? [path.slice(1)] : [])));
/** What the list `value` holds once its items stand elsewhere in a list. */
const moved = (value: Places): Places => placesOf([...value.values()].map((path) => (path.length === 0 ? path : [null, ...path.slice(1)])));
/** What a value holds that holds `value` under `key`. */
const inside = (key: string | null, value: Places): Places => placesOf([...value.values()].map((path) => [key, ...path]));

interface Ast { op: string; args: unknown }
const isAst = (node: unknown): node is Ast => typeof node === 'object' && node !== null && typeof (node as Ast).op === 'string';
const partsOf = ({ args }: Ast): unknown[] => (Array.isArray(args) ? args : [args]);
/** Every source node inside `node`, at any depth of lists. */
const nodesIn = (node: unknown): Ast[] => (Array.isArray(node) ? node.flatMap(nodesIn) : isAst(node) ? [node] : []);

const MEMBER = new Set(['.', '.?', '[]', '[?]']);
const COMPARE = new Set(['==', '!=', '<', '<=', '>', '>=', 'in']);
/** Functions that answer whether something is there at all. */
const IS_THERE = new Set(['has', 'isBlank', 'isEmpty', 'hasValue']);
/** Functions that answer yes or no. */
const YES_NO = new Set([...IS_THERE, 'startsWith', 'endsWith', 'contains', 'matches', 'exists', 'all', 'exists_one', 'bool']);
/** Functions that answer one of what they are given. */
const ONE_OF = new Set(['coalesce', 'orValue', 'or', 'value', 'of', 'ofNonZeroValue', 'dyn']);

/** A call, however it is written: its name, what it is called on, and its arguments. */
function callOf({ op, args }: Ast): { name: string; on?: unknown; given: unknown[] } | undefined {
  if (op === 'call') return { name: String((args as unknown[])[0]), given: (args as [unknown, unknown[]])[1] };
  if (op === 'rcall') return { name: String((args as unknown[])[0]), on: (args as unknown[])[1], given: (args as [unknown, unknown, unknown[]])[2] };
  return undefined;
}
/** The key a member or an index names, or `null` where it is computed. */
function keyOf(key: unknown): string | null {
  if (!isAst(key)) return typeof key === 'string' ? key : null;
  return key.op === 'value' && ['string', 'bigint', 'number'].includes(typeof key.args) ? String(key.args) : null;
}
const nameOf = (node: unknown): string | undefined => (isAst(node) && node.op === 'id' ? String(node.args) : undefined);
/** The variable a chain of written keys may name, `vars.` left out: a variable's name may have dots. */
function chainOf(node: unknown): string | undefined {
  const keys: string[] = [];
  let at = node;
  while (isAst(at) && MEMBER.has(at.op)) {
    const [base, key] = at.args as [unknown, unknown];
    const written = keyOf(key);
    if (written === null) return undefined;
    keys.push(written);
    at = base;
  }
  const root = nameOf(at);
  if (root === undefined) return undefined;
  if (root !== 'vars' || keys.length === 0) keys.push(root);
  return keys.reverse().join('.');
}
/** Whether `node` reads a name that `local` does not bind. */
const readsNames = (node: Ast): boolean => node.op === 'id' || nodesIn(partsOf(node)).some(readsNames);
const isNothing = (node: unknown): boolean => isAst(node) && node.op === 'value' && (node.args === null || node.args === '');

/** Whether the source answers yes or no, which is never an id. */
function isYesNo(node: Ast): boolean {
  return COMPARE.has(node.op) || ['&&', '||', '!_'].includes(node.op) || YES_NO.has(callOf(node)?.name ?? '');
}

type Local<T> = ReadonlyMap<string, T>;

/** What the value of `node` holds, where `read` says what a variable does. */
function heldBy(node: unknown, read: (name: string) => Places, local: Local<Places> = new Map()): Places {
  const of = (at: unknown, names = local): Places => heldBy(at, read, names);
  const any = (nodes: unknown): boolean => nodesIn(nodes).some((each) => of(each).size > 0);
  if (!isAst(node) || node.op === 'value') return NONE;
  const parts = partsOf(node);
  // `vars` alone is every variable of the run.
  if (node.op === 'id') return local.get(String(node.args)) ?? (node.args === 'vars' ? WHOLE : read(String(node.args)));
  if (MEMBER.has(node.op)) {
    const [base, key] = parts;
    const name = chainOf(node);
    const root = name === undefined ? undefined : name.split('.', 1)[0]!;
    const own = name !== undefined && !local.has(root!) ? read(name) : NONE;
    const ofVars = root !== undefined && nameOf(base) === 'vars' && !local.has('vars');
    return union([ofVars ? NONE : under(of(base), keyOf(key)), own, wholeIf(any(key))]);
  }
  if (node.op === 'list') return union(parts.map((each) => inside(null, of(each))));
  if (node.op === 'map') return union((parts as Array<[unknown, unknown]>).flatMap(([key, value]) => [inside(keyOf(key), of(value)), wholeIf(any(key))]));
  if (node.op === '?:') return union([wholeIf(any(parts[0])), of(parts[1]), of(parts[2])]);
  if (node.op === '+') return union([of(parts[0]), moved(of(parts[1]))]);
  if ((node.op === '==' || node.op === '!=') && parts.some(isNothing)) return NONE;
  const call = callOf(node);
  if (!call) return wholeIf(any(parts));
  const { name, on, given } = call;
  if (IS_THERE.has(name)) return NONE;
  if (name === 'size' || name === 'len') return wholeIf([on, ...given].some((each) => of(each).has('[]')));
  if (ONE_OF.has(name)) return union([on, ...given].map((each) => of(each)));
  const bound = on === undefined ? undefined : nameOf(given[0]);
  if (bound !== undefined && given.length > 1 && ['filter', 'map', 'exists', 'all', 'exists_one'].includes(name)) {
    const list = of(on);
    const names = new Map(local).set(bound, under(list, null));
    const last = of(given[given.length - 1], names);
    if (name === 'filter') return union([moved(list), wholeIf(last.size > 0 && isAst(on) && !readsNames(on))]);
    if (name === 'map') return union([inside(null, last), wholeIf(given.length > 2 && of(given[1], names).size > 0 && isAst(on) && !readsNames(on))]);
    return wholeIf(last.size > 0);
  }
  return wholeIf(any([on, given]));
}

/** One source of the flow: the variable it sets, to the value itself or to `each` item of it. */
interface Source { to: string; each: boolean; ast: unknown }

/** Whether `flow` is one whose variables can be told, and every source in it that sets one. */
function sourcesOf(flow: unknown, parse: CelSourceParser): Source[] {
  const sources: Source[] = [];
  const add = (to: string, slot: unknown, each: boolean): void => {
    const { dialect, source } = (typeof slot === 'object' && slot !== null ? slot : {}) as Record<string, unknown>;
    if (dialect !== 'cel' || typeof source !== 'string') return;
    sources.push({ to, each, ast: parse(source) });
  };
  for (const { to, slot, each } of flowBindings(flow)) add(to, slot, each);
  return sources;
}

/** Calls `at` with each variable the value of `node` at `path` comes from as it is, and where in that variable it stands. */
function comesFrom(node: unknown, path: FlowValuePath, at: (name: string, path: FlowValuePath) => void, local: Local<(path: FlowValuePath) => void> = new Map()): void {
  const from = (each: unknown, rest: FlowValuePath, names = local): void => comesFrom(each, rest, at, names);
  if (!isAst(node) || node.op === 'value') return;
  const parts = partsOf(node);
  if (node.op === 'id') {
    const bound = local.get(String(node.args));
    if (bound) bound(path);
    else at(String(node.args), path);
    return;
  }
  if (MEMBER.has(node.op)) {
    const name = chainOf(node);
    if (name !== undefined && !local.has(name.split('.', 1)[0]!)) at(name, path);
    from(parts[0], [keyOf(parts[1]), ...path]);
    return;
  }
  // The `id` itself is computed here: what it is computed from is another value.
  if (path.length === 0 && node.op !== '?:' && !ONE_OF.has(callOf(node)?.name ?? '')) return;
  if (node.op === 'list') return parts.forEach((each) => from(each, path.slice(1)));
  if (node.op === 'map') return (parts as Array<[unknown, unknown]>).forEach(([key, value]) => { if (sameKey(keyOf(key), path[0]!)) from(value, path.slice(1)); });
  if (node.op === '?:') return [parts[1], parts[2]].forEach((each) => from(each, path));
  // An item stands elsewhere in the right one of two lists, and in a list it is filtered from.
  const elsewhere = path.length === 0 ? path : [null, ...path.slice(1)];
  if (node.op === '+') return [path, elsewhere].forEach((at, side) => from(parts[side], at));
  const { name = '', on, given = [] } = callOf(node) ?? {};
  if (ONE_OF.has(name)) return [on, ...given].forEach((each) => from(each, path));
  if (name === 'filter') return from(on, elsewhere);
  const bound = nameOf(given[0]);
  if (name === 'map' && bound !== undefined) return from(given[given.length - 1], path.slice(1), new Map(local).set(bound, (rest) => from(on, [null, ...rest])));
  // How its items come about cannot be told, so each variable it reads counts whole.
  for (const each of nodesIn(parts)) allNames(each, (read) => { if (!local.has(read)) at(read, []); });
}
function allNames(node: Ast, at: (name: string) => void): void {
  const name = nameOf(node);
  if (name !== undefined) at(name);
  else nodesIn(partsOf(node)).forEach((each) => allNames(each, at));
}

/**
 * What each slot of the `map` step with `config`, in `flow`, hands on that is
 * made of an item's own `id`. `flow` is `undefined` where it is not known: every
 * variable but the item then counts as made of one.
 */
export function madeOfItemIds(
  flow: unknown, config: Readonly<Record<string, unknown>>, parse: CelSourceParser, work: { done: number } = { done: 0 },
): (slot: unknown) => MadeOfItemIds | undefined {
  const item = itemNameOf(config);
  const index = config.indexVariable;
  const listed = Array.isArray((flow as { nodes?: unknown } | undefined)?.nodes) && !hidesSteps(flow) ? sourcesOf(flow, parse) : undefined;
  let told = listed !== undefined && listed.every(({ to }) => to.split('.').length <= MAX_KEPT);
  const sources = listed !== undefined && told ? listed : [];
  /** The variables whose name goes on after `name` and a dot, by each such `name`. */
  const longer = new Map<string, Array<{ name: string; rest: string[] }>>();
  for (const name of new Set(sources.map(({ to }) => to))) {
    const parts = name.split('.');
    for (let at = 1; at < parts.length; at += 1) {
      const start = parts.slice(0, at).join('.');
      (longer.get(start) ?? longer.set(start, []).get(start)!).push({ name, rest: parts.slice(at) });
    }
  }
  const settingOf = new Map<string, Source[]>();
  for (const source of sources) (settingOf.get(source.to) ?? settingOf.set(source.to, []).get(source.to)!).push(source);

  /** What each variable holds, first by where the items come from. */
  const held = new Map<string, Places>([[item, placesOf([['id']])]]);
  const pending: Array<[string, FlowValuePath]> = [];
  const came = (name: string, path: FlowValuePath): void => {
    const before = held.get(name) ?? NONE;
    const next = union([before, placesOf([path])]);
    if (next.size === before.size && [...next.keys()].every((key) => before.has(key))) return;
    held.set(name, next);
    pending.push([name, next.has('[]') ? [] : path]);
  };
  const { dialect, source } = (typeof config.collection === 'object' && config.collection !== null ? config.collection : {}) as Record<string, unknown>;
  if (told && dialect === 'cel' && typeof source === 'string') comesFrom(parse(source), [null, 'id'], came);
  for (let next = pending.pop(); next; next = pending.pop()) {
    const [name, path] = next;
    for (const { ast, each } of settingOf.get(name) ?? []) comesFrom(ast, each ? [null, ...path] : path, came);
    for (const { name: full, rest } of longer.get(name) ?? []) {
      if (rest.length <= path.length && rest.every((part, at) => sameKey(part, path[at]!))) came(full, path.slice(rest.length));
    }
  }

  // What is made of them, until no variable holds more.
  const readBy = new Map<string, Set<Source>>();
  const reading = (name: string, by?: Source): Places => {
    if (by) (readBy.get(name) ?? readBy.set(name, new Set()).get(name)!).add(by);
    if (by) work.done = Math.min(work.done + 1 + (longer.get(name)?.length ?? 0), MAX_ITEM_ID_WORK);
    if (work.done === MAX_ITEM_ID_WORK) told = false;
    if (!told && ![item, index, 'current_user'].includes(name.split('.', 1)[0]!)) return WHOLE;
    return union([held.get(name) ?? NONE, ...(longer.get(name) ?? []).map(({ name: full, rest }) => {
      if (by) (readBy.get(full) ?? readBy.set(full, new Set()).get(full)!).add(by);
      return rest.reduceRight((value, part) => inside(part, value), held.get(full) ?? NONE);
    })]);
  };
  const open = new Set(sources);
  for (const each of open) {
    if (!told) break;
    open.delete(each);
    const value = each.ast === null ? WHOLE : heldBy(each.ast, (name) => reading(name, each));
    const before = held.get(each.to) ?? NONE;
    const next = union([before, each.each ? under(value, null) : value]);
    if (next.size === before.size && [...next.keys()].every((key) => before.has(key))) continue;
    held.set(each.to, next);
    for (const reader of readBy.get(each.to) ?? []) open.add(reader);
  }

  /** What each variable a slot reads holds in the end. */
  const settled = new Map<string, Places>();
  return (slot) => {
    const { dialect: kind, source: text } = (typeof slot === 'object' && slot !== null ? slot : {}) as Record<string, unknown>;
    if (kind !== 'cel' || typeof text !== 'string') return undefined;
    const ast = parse(text);
    if (isAst(ast) && isYesNo(ast)) return undefined;
    let via: string | undefined;
    const places = !isAst(ast) ? WHOLE : heldBy(ast, (name) => {
      if (name === index && name !== item) return NONE;
      const holds = settled.get(name) ?? settled.set(name, reading(name)).get(name)!;
      if (holds.size > 0 && name !== item) via ??= name;
      return holds;
    });
    return places.size === 0 ? undefined : { places: [...places.values()], ...(via === undefined ? {} : { via }) };
  };
}
