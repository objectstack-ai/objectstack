// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A hook body's change to `ctx.result` reaches the caller.
 *
 * On an `after*` event a handler may shape the operation's result: change a
 * record in place, drop a row or a key, assign another list, answer `null` or
 * `false`. In process the handler holds the engine's own objects, so nothing
 * has to be carried. A body runs in the sandbox on a copy, so this module
 * carries the change back: it shows the body a copy, compares what the body
 * left with what it was shown, and replays the DIFFERENCES onto the engine's
 * own objects.
 *
 * ## Only differences travel, never the copy
 *
 * The copy is JSON, and an engine value need not be: a `Date`, bytes, a
 * `bigint`, `NaN`, a key holding `undefined`. Handing the whole copy back would
 * replace each of those with its JSON form on a run that changed nothing. So a
 * value the body did not change is never written, and the engine's own value
 * stands.
 *
 * Every object of the copy is known by identity (a `Map` built before the body
 * runs), so `filter`, `sort`, `splice` and a new array around the same records
 * all resolve to the engine's own records. An object the body BUILT
 * (`{ ...row, label }`) has no identity to go by: it is matched to the record
 * with the same `id`, and where its copy of a value equals what the body was
 * shown, the engine's value is put back. That restores a value's type and can
 * do no more: what is put back always has the JSON form the body left there,
 * so a value the body changed or removed stays changed or removed. A built
 * object that matches no record by `id` (an id left out, a new id) is matched
 * by key and text instead, which puts back the same values except a non-finite
 * number, whose JSON form is `null` and does not say which it was.
 *
 * ## All of it or none of it
 *
 * The change is worked out in full first ({@link HookResultCarry.close}) and
 * applied after ({@link HookResultChange.commit}), with an undo if applying it
 * fails. Whatever cannot be carried (a function, a cycle, an object that is no
 * plain object, an edit inside bytes or another value the copy only
 * describes) refuses the whole operation; the caller is never answered with
 * the change left out.
 *
 * ## The comparison is not the body's to change
 *
 * The half that runs in the sandbox is compiled before the body, holds the
 * built-ins it uses, keeps its records in a closure no body code can name, and
 * reads each value once. It runs on its own time budget, so it never spends
 * the body's, and the body's own memory cap is raised by what it keeps.
 */

import type { QuickJSContext, QuickJSHandle } from 'quickjs-emscripten';

/**
 * Sandbox memory the comparison keeps for one shown object and one shown key,
 * rounded DOWN. The body runs under its own limit plus this, so what is given
 * here and not used would be the body's. What the comparison takes above it
 * counts as handed to the body, as `ctx.result` itself does.
 */
const BYTES_PER_NODE = 128;
const BYTES_PER_KEY = 8;
/** Room to write the difference down, over what the text of the result needs. */
const CLOSE_HEADROOM_BYTES = 8 * 1024 * 1024;

type Bag = Record<string, unknown>;

/**
 * What the replay may do with the engine's value behind one shown object:
 * `live` (its keys are the shown keys, so an edit is replayed on it), `whole`
 * (the copy only describes it: bytes, a `Map`, anything with a `toJSON`), or
 * `copy` (it lies inside a `whole` one and has no engine value of its own).
 */
type NodeKind = 'live' | 'whole' | 'copy';

interface ShownNode {
  seen: Bag | unknown[];
  /** The engine's value; for `copy`, the shown one. */
  value: object;
  kind: NodeKind;
  /** Keys whose engine value differs from its JSON form. */
  exotic?: Map<string, unknown>;
  /** Shown children, by key. */
  kids?: Map<string, number>;
  parent: number;
  key: string;
}

/** What the sandbox wrote for one value: a JSON primitive, or a tagged reference. */
type Encoded = string | number | boolean | null | readonly ['r' | 'w', number] | readonly ['u'] | readonly ['n' | 'b', string] | readonly ['d', number | null];
type EncodedPairs = ReadonlyArray<readonly [string, Encoded]>;

interface Difference {
  root: Encoded;
  /** `[node, sets, removed]` for a record, `[node, items, extras]` for a list. */
  edits: ReadonlyArray<readonly [number, EncodedPairs, readonly string[]] | readonly [number, readonly Encoded[], EncodedPairs]>;
  /** Built objects: `[0, pairs]` for a record, `[1, items, extras]` for a list. */
  built: ReadonlyArray<readonly [0, EncodedPairs] | readonly [1, readonly Encoded[], EncodedPairs]>;
}

/** A change that was worked out in full and can be applied. */
export interface HookResultChange {
  /** Replay it onto the engine's own objects and answer the new `ctx.result`. */
  commit(): unknown;
}

const isObject = (v: unknown): v is object => typeof v === 'object' && v !== null;
const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** Set an own key whatever it is called (`__proto__` included). */
function setOwn(o: object, k: string, v: unknown): void {
  Object.defineProperty(o, k, { value: v, enumerable: true, configurable: true, writable: true });
}

function kindOf(v: object): NodeKind {
  if (Array.isArray(v)) return 'live';
  if (ArrayBuffer.isView(v)) return 'whole';
  return Object.prototype.toString.call(v) === '[object Object]' ? 'live' : 'whole';
}

/**
 * The copy of the engine's result a body is shown, and the engine value behind
 * each object of it. It reads as the result's JSON form, except that an object
 * the result holds twice (one related record under two rows) is shown in both
 * places, as one object, and a key holding `undefined` is there, as it is in
 * process. A key that leads back to its own holder is left out.
 *
 * Nodes are numbered in the order the sandbox half numbers them: an object
 * before what it holds, its keys in order.
 */
class ShownResult {
  readonly nodes: ShownNode[] = [];
  /** `[holder, key, target]` for each further place of an object held twice. */
  readonly aliases: Array<[number, string | number, number]> = [];
  /** `[holder, key]` for each key whose value is `undefined`: JSON has no text for one, so it is set apart. */
  readonly unset: Array<[number, string | number]> = [];
  readonly root: unknown;
  keyCount = 0;

  constructor(result: unknown) {
    const numbered = new Map<object, number>();
    const onPath = new Set<object>();
    /** `held` is the engine object on the path, `source` what its keys are read from. */
    type Frame = { held: object; source: object; node: number; keys: string[]; at: number };
    const stack: Frame[] = [];

    const enter = (source: object, shownAs: object, kind: NodeKind, parent: number, key: string): Bag | unknown[] => {
      const seen: Bag | unknown[] = Array.isArray(shownAs) ? [] : {};
      const node = this.nodes.length;
      this.nodes.push({ seen, value: kind === 'copy' ? seen : source, kind, parent, key });
      numbered.set(source, node);
      onPath.add(source);
      const keys = Array.isArray(shownAs) ? Array.from({ length: shownAs.length }, (_, i) => String(i)) : Object.keys(shownAs);
      this.keyCount += keys.length;
      stack.push({ held: source, source: shownAs, node, keys, at: 0 });
      return seen;
    };

    /** The shown form of `value`, or `absent` when JSON has none. */
    const absent = Symbol('absent');
    const show = (value: unknown, parent: number, key: string): unknown => {
      const inCopy = parent >= 0 && this.nodes[parent].kind !== 'live';
      let v = value;
      const described = !inCopy && (isObject(v) || typeof v === 'bigint') && typeof (v as { toJSON?: unknown }).toJSON === 'function';
      if (described) v = (v as unknown as { toJSON(k: string): unknown }).toJSON(key);
      if (v instanceof Number || v instanceof String || v instanceof Boolean) v = v.valueOf();
      switch (typeof v) {
        case 'string':
        case 'boolean':
          return v;
        case 'number':
          return Number.isFinite(v) ? v : null;
        case 'bigint':
          return v.toString();
        case 'object':
          break;
        default:
          return absent;
      }
      if (v === null) return null;
      if (described) {
        // A fresh plain tree, so every object in it is the copy's own.
        const tree: unknown = JSON.parse(JSON.stringify(v, withoutBigIntOrCycle()) ?? 'null');
        return isObject(tree) ? enter(value as object, tree, 'whole', parent, key) : tree;
      }
      const source = v as object;
      const known = numbered.get(source);
      if (known !== undefined) {
        if (onPath.has(source)) return absent;
        this.aliases.push([parent, Array.isArray(this.nodes[parent].seen) ? Number(key) : key, known]);
        this.kid(parent, key, known);
        return null;
      }
      const kind: NodeKind = inCopy ? 'copy' : kindOf(source);
      return enter(source, source, kind, parent, key);
    };

    const first = show(result, -1, '');
    this.root = first === absent ? null : first;
    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      if (frame.at === frame.keys.length) {
        stack.pop();
        onPath.delete(frame.held);
        continue;
      }
      const key = frame.keys[frame.at++];
      const node = this.nodes[frame.node];
      const value = (frame.source as Bag)[key];
      const before = this.nodes.length;
      const shown = show(value, frame.node, key);
      if (this.nodes.length > before) this.kid(frame.node, key, before);
      if (value === undefined && node.kind === 'live') {
        this.unset.push([frame.node, Array.isArray(node.seen) ? Number(key) : key]);
        if (Array.isArray(node.seen)) node.seen[Number(key)] = undefined;
        continue;
      }
      if (shown === absent) {
        if (Array.isArray(node.seen)) {
          node.seen[Number(key)] = null;
          (node.exotic ??= new Map()).set(key, value);
        }
        continue;
      }
      if (Array.isArray(node.seen)) node.seen[Number(key)] = shown;
      else if (key === '__proto__') setOwn(node.seen, key, shown);
      else (node.seen as Bag)[key] = shown;
      if (!isObject(shown) && !node.kids?.has(key) && !Object.is(shown, value)) (node.exotic ??= new Map()).set(key, value);
    }
  }

  private kid(parent: number, key: string, child: number): void {
    if (parent >= 0) (this.nodes[parent].kids ??= new Map()).set(key, child);
  }

  /** Where a node sits, for a message: `[3].contact`. */
  pathOf(node: number): string {
    let path = '';
    for (let i = node; i > 0; i = this.nodes[i].parent) {
      const { parent, key } = this.nodes[i];
      path = (Array.isArray(this.nodes[parent].seen) ? `[${key}]` : `.${key}`) + path;
    }
    return `ctx.result${path}`;
  }
}

/** The sandbox boundary's tolerance, for the tree a `toJSON` answers. */
function withoutBigIntOrCycle(): (this: unknown, key: string, value: unknown) => unknown {
  const seen = new WeakSet<object>();
  return function (_key, value) {
    if (typeof value === 'bigint') return value.toString();
    if (isObject(value)) {
      if (seen.has(value)) return undefined;
      seen.add(value);
    }
    return value;
  };
}

/**
 * The half that runs in the sandbox. `open` shows the body the copy and
 * remembers it; `close` answers `null` when `ctx.result` is as it was shown, or
 * the difference as text.
 *
 * Every built-in is taken before the body runs and called through the taken
 * `Reflect.apply`; after the body has run nothing here writes to an ordinary
 * array or object, so a setter the body put on a prototype is never reached.
 */
const SANDBOX_HALF = `(function () {
  'use strict';
  var parse = JSON.parse, stringify = JSON.stringify, isArray = Array.isArray, keysOf = Object.keys;
  var ownKeys = Reflect.ownKeys, apply = Reflect.apply, protoOf = Object.getPrototypeOf, ownProp = Object.getOwnPropertyDescriptor;
  var define = Object.defineProperty, create = Object.create, assign = Object.assign;
  var hasOwn = Object.prototype.hasOwnProperty, slice = Array.prototype.slice, getTime = Date.prototype.getTime;
  var MapClass = Map, mapGet = Map.prototype.get, mapSet = Map.prototype.set;
  var objectProto = Object.prototype;
  var numbered = new MapClass(), shown = [], snaps = [], ctx, root, refusal = null;

  function open(context, text, aliases, unset) {
    ctx = context;
    if (text === undefined) return;
    root = parse(text);
    var i, j, o, c, ks, stack, n;
    if (typeof root === 'object' && root !== null) {
      stack = [root]; n = 1;
      while (n > 0) {
        o = stack[--n];
        numbered.set(o, shown.length);
        shown.push(o);
        if (isArray(o)) {
          for (j = o.length - 1; j >= 0; j--) { c = o[j]; if (typeof c === 'object' && c !== null) stack[n++] = c; }
        } else {
          ks = keysOf(o);
          for (j = ks.length - 1; j >= 0; j--) { c = o[ks[j]]; if (typeof c === 'object' && c !== null) stack[n++] = c; }
        }
      }
      var also = parse(aliases);
      for (i = 0; i < also.length; i++) {
        define(shown[also[i][0]], also[i][1], { value: shown[also[i][2]], enumerable: true, configurable: true, writable: true });
      }
      also = parse(unset);
      for (i = 0; i < also.length; i++) {
        define(shown[also[i][0]], also[i][1], { value: undefined, enumerable: true, configurable: true, writable: true });
      }
      for (i = 0; i < shown.length; i++) snaps.push(isArray(shown[i]) ? apply(slice, shown[i], []) : assign(create(null), shown[i]));
    }
    ctx.result = root;
  }

  // The copy did not fit. A body that reads it is told; one that does not is not
  // concerned. What was taken in of it is let go of, so none of it is the body's.
  function refuse(context, message, faultMark) {
    ctx = context;
    numbered = new MapClass(); shown = []; snaps = [];
    if (root !== undefined) root = create(null);
    refusal = function () { throw define(new Error(message), faultMark, { value: true }); };
    define(ctx, 'result', {
      configurable: true, enumerable: true, get: refusal,
      set: function (v) { define(ctx, 'result', { value: v, configurable: true, enumerable: true, writable: true }); },
    });
  }

  function close() {
    var STOP = create(null), why = '';
    var work = create(null), queued = 0, done = 0, touched = create(null);
    var builtAt = new MapClass(), builtList = create(null), builtCount = 0;
    var edits = '', built = '';
    function stop(kind, holder, key) {
      why = '{"stop":' + stringify(kind) + ',"at":' + holder + ',"key":' + (typeof key === 'string' ? stringify(key) : 'null') + '}';
      throw STOP;
    }
    function touch(i) { if (touched[i] !== true) { touched[i] = true; work[queued++] = i; } }
    function ref(v, holder, key) {
      var t = typeof v, i, p, ms;
      if (t === 'string') return stringify(v);
      if (t === 'number') {
        if (v !== v || v === Infinity || v === -Infinity) return '["n","' + v + '"]';
        return v === 0 && 1 / v < 0 ? '-0' : '' + v;
      }
      if (t === 'boolean') return v ? 'true' : 'false';
      if (v === null) return 'null';
      if (t === 'undefined') return '["u"]';
      if (t === 'bigint') return '["b","' + v + '"]';
      if (t !== 'object') stop(t, holder, key);
      i = apply(mapGet, numbered, [v]);
      if (i !== undefined) { touch(i); return '["r",' + i + ']'; }
      i = apply(mapGet, builtAt, [v]);
      if (i === undefined) {
        if (!isArray(v)) {
          p = protoOf(v);
          if (p !== objectProto && p !== null) {
            ms = undefined;
            try { ms = apply(getTime, v, []); } catch (e) { stop('object', holder, key); }
            return '["d",' + (ms === ms ? ms : 'null') + ']';
          }
        }
        i = builtCount++;
        apply(mapSet, builtAt, [v, i]);
        builtList[i] = v;
        work[queued++] = -1 - i;
      }
      return '["w",' + i + ']';
    }
    function items(o, holder) {
      var out = '', n = o.length, j;
      for (j = 0; j < n; j++) out += (j > 0 ? ',' : '') + ref(o[j], holder, '' + j);
      return '[' + out + ']';
    }
    // A list's keys beside its items, or '' when it has none.
    function extras(o, holder) {
      var all = ownKeys(o), out = '', n = all.length, j, k;
      for (j = n - 1; j >= 0; j--) {
        k = all[j];
        if (k === 'length') continue;
        if (typeof k !== 'string') stop('symbol', holder, k);
        if ('' + (k >>> 0) === k) break;
        out = '[' + stringify(k) + ',' + ref(o[k], holder, k) + ']' + (out === '' ? '' : ',') + out;
      }
      return out;
    }
    function plainKeys(o, holder) {
      var ks = keysOf(o);
      if (ownKeys(o).length !== ks.length) stop('hidden', holder, null);
      return ks;
    }
    function compareList(i, o, was) {
      var n = o.length, same = n === was.length, j, c, more;
      for (j = 0; same && j < n; j++) {
        c = o[j];
        if (c !== was[j]) same = false;
        else if (typeof c === 'object' && c !== null) touch(apply(mapGet, numbered, [c]));
      }
      more = extras(o, i);
      if (same && more === '') return;
      edits += (edits === '' ? '' : ',') + '[' + i + ',' + items(o, i) + ',[' + more + ']]';
    }
    function compareRecord(i, o, was) {
      var ks = plainKeys(o, i), n = ks.length, kept = 0, sets = '', gone = '', j, k, c, w, before;
      for (j = 0; j < n; j++) {
        k = ks[j]; c = o[k]; w = was[k];
        if (w !== undefined || apply(hasOwn, was, [k])) {
          kept++;
          if (c === w) { if (typeof c === 'object' && c !== null) touch(apply(mapGet, numbered, [c])); continue; }
        }
        sets += (sets === '' ? '' : ',') + '[' + stringify(k) + ',' + ref(c, i, k) + ']';
      }
      before = keysOf(was);
      if (kept !== before.length) {
        for (j = 0; j < before.length; j++) {
          if (!apply(hasOwn, o, [before[j]])) gone += (gone === '' ? '' : ',') + stringify(before[j]);
        }
      }
      if (sets !== '' || gone !== '') edits += (edits === '' ? '' : ',') + '[' + i + ',[' + sets + '],[' + gone + ']]';
    }
    function describe(o) {
      var ks, n, j, out = '', list;
      if (isArray(o)) { list = items(o, -1); return '[1,' + list + ',[' + extras(o, -1) + ']]'; }
      ks = plainKeys(o, -1); n = ks.length;
      for (j = 0; j < n; j++) out += (j > 0 ? ',' : '') + '[' + stringify(ks[j]) + ',' + ref(o[ks[j]], -1, ks[j]) + ']';
      return '[0,[' + out + ']]';
    }
    try {
      if (refusal !== null) {
        var d = ownProp(ctx, 'result');
        if (d !== undefined && apply(hasOwn, d, ['get']) && d.get === refusal) return null;
      }
      var v = ctx.result, top = ref(v, -1, null), i;
      while (done < queued) {
        i = work[done++];
        if (i < 0) built += (built === '' ? '' : ',') + describe(builtList[-1 - i]);
        else if (isArray(snaps[i])) compareList(i, shown[i], snaps[i]);
        else compareRecord(i, shown[i], snaps[i]);
      }
      if (v === root && edits === '') return null;
      return '{"root":' + top + ',"edits":[' + edits + '],"built":[' + built + ']}';
    } catch (e) {
      return e === STOP ? why : '{"stop":"unreadable","at":-1,"key":null}';
    }
  }
  return { open: open, refuse: refuse, close: close };
})()`;

/** What a value the sandbox half stopped at is called, for the hook's author. */
const STOP_REASONS: Readonly<Record<string, string>> = {
  function: 'holds a function',
  symbol: 'holds a symbol, or a key that is one',
  object: 'holds an object that is no plain object, list or date (a promise that was not awaited, a Map, a class instance)',
  hidden: 'has a key that is not enumerable, or that is a symbol',
  unreadable: 'could not be read',
};

/** Raised by this module; the runner answers it in its own words. */
class CarryRefusal extends Error {}

const refusals = new WeakSet<object>();

/** Is this the error of a change to `ctx.result` that could not be carried back? */
export function isHookResultNotCarried(err: unknown): err is Error {
  return isObject(err) && refusals.has(err);
}

function refused(host: HookResultCarryHost, reason: string): Error {
  const err = host.refusal(reason);
  refusals.add(err);
  return err;
}

/** The refusal for whatever `close` stopped at: its own words, or an unforeseen error kept as the `cause`. */
function refusedFor(host: HookResultCarryHost, stopped: unknown): Error {
  if (stopped instanceof CarryRefusal) return refused(host, stopped.message);
  const err = refused(host, 'working it out failed');
  Object.defineProperty(err, 'cause', { value: stopped, configurable: true, writable: true });
  return err;
}

export interface HookResultCarry {
  /**
   * Compare after the body has settled. `undefined` when it changed nothing;
   * otherwise the change, worked out in full. Throws the refusal when the
   * result changed and the change cannot be carried, and nothing but a refusal
   * whatever goes wrong here: the body ran, so its change would be missing.
   */
  close(): HookResultChange | undefined;
  /** `close`, asked only whether the body changed the result. Never throws. */
  changed(): boolean;
  dispose(): void;
}

export interface HookResultCarryHost {
  /** Run the sandbox half on its own time budget, not the body's. It bounds a getter or a proxy the body left in the result. */
  offBodyBudget<T>(run: () => T): T;
  /** Raise the sandbox's memory cap this far above the body's own. Until the body has settled, by no more than the limit once again. */
  allowExtraMemory(bytes: number): void;
  /** The key that marks an error in the sandbox as the sandbox's own fault. */
  readonly faultMark: string;
  /** The error a change that cannot be carried is refused with. */
  refusal(reason: string): Error;
}

/**
 * Show the body `result` and arm the comparison. Called after `ctx` is
 * installed and before the body runs.
 */
export function openHookResultCarry(
  vm: QuickJSContext,
  ctxH: QuickJSHandle,
  result: unknown,
  host: HookResultCarryHost,
): HookResultCarry {
  const shown = new ShownResult(result);
  const text = result === undefined ? undefined : JSON.stringify(shown.root);
  const bookkeeping = shown.nodes.length * BYTES_PER_NODE + shown.keyCount * BYTES_PER_KEY;
  host.allowExtraMemory(bookkeeping);

  const made = vm.evalCode(SANDBOX_HALF);
  if (made.error) {
    made.error.dispose();
    throw refused(host, 'the sandbox could not prepare the comparison');
  }
  const half = made.value;
  const closeH = vm.getProp(half, 'close');

  const call = (fn: string, ...args: QuickJSHandle[]): boolean => {
    const fnH = vm.getProp(half, fn);
    try {
      const r = host.offBodyBudget(() => vm.callFunction(fnH, vm.undefined, ctxH, ...args));
      if (r.error) {
        r.error.dispose();
        return false;
      }
      r.value.dispose();
      return true;
    } finally {
      fnH.dispose();
      for (const a of args) a.dispose();
    }
  };

  // No result to show: `ctx.result` stays absent, and an assignment is the change.
  const opened = text === undefined
    ? call('open')
    : call('open', vm.newString(text), vm.newString(JSON.stringify(shown.aliases)), vm.newString(JSON.stringify(shown.unset)));
  if (!opened) {
    call('refuse', vm.newString('ctx.result is too large or too deeply nested to hand to this script'), vm.newString(host.faultMark));
    // There is nothing to compare with, so the body runs under its own limit alone.
    host.allowExtraMemory(0);
  }

  const readDifference = (): string | undefined => {
    host.allowExtraMemory(bookkeeping + CLOSE_HEADROOM_BYTES + (text?.length ?? 0) * 4);
    const r = host.offBodyBudget(() => vm.callFunction(closeH, vm.undefined));
    if (r.error) {
      r.error.dispose();
      throw new CarryRefusal('comparing it took too long or too much memory');
    }
    const answer = vm.typeof(r.value) === 'string' ? vm.getString(r.value) : undefined;
    r.value.dispose();
    return answer;
  };

  return {
    close() {
      try {
        const answer = readDifference();
        if (answer === undefined) return undefined;
        const parsed = JSON.parse(answer) as Difference | { stop: string; at: number; key: string | null };
        if ('stop' in parsed) {
          const place = parsed.at >= 0 ? shown.pathOf(parsed.at) : 'the new ctx.result';
          const named = parsed.key === null ? place : `${place}, key '${parsed.key}'`;
          throw new CarryRefusal(`${named}, ${STOP_REASONS[parsed.stop] ?? STOP_REASONS.unreadable}`);
        }
        return planChange(shown, parsed, host);
      } catch (err) {
        throw refusedFor(host, err);
      }
    },
    changed() {
      try {
        return readDifference() !== undefined;
      } catch {
        return true;
      }
    },
    dispose() {
      if (closeH.alive) closeH.dispose();
      if (half.alive) half.dispose();
    },
  };
}

/** The nodes a value of the difference leads to: a shown one as its number, a built one as `-1 - n`. */
function leadsTo(v: Encoded): number | undefined {
  if (!Array.isArray(v)) return undefined;
  if (v[0] === 'r') return v[1] as number;
  return v[0] === 'w' ? -1 - (v[1] as number) : undefined;
}

/** Work a difference out in full, touching nothing of the engine's. */
function planChange(shown: ShownResult, diff: Difference, host: HookResultCarryHost): HookResultChange {
  const editOf = new Map(diff.edits.map((e) => [e[0], e] as const));
  const isList = (node: number): boolean => Array.isArray(shown.nodes[node].seen);

  for (const node of editOf.keys()) {
    if (shown.nodes[node].kind !== 'live') {
      throw new CarryRefusal(`${shown.pathOf(node)} is a copy of a value a script cannot edit in place`);
    }
  }
  refuseCycle(shown, diff, editOf, isList);

  // ── The engine's value behind a primitive the body copied ────────────────
  let byId: Map<unknown, ShownNode[]> | undefined;
  const recordsNamed = (id: unknown): readonly ShownNode[] => {
    if (typeof id !== 'string' && typeof id !== 'number') return [];
    if (!byId) {
      byId = new Map();
      for (const node of shown.nodes) {
        if (node.kind !== 'live' || Array.isArray(node.seen) || !own(node.seen, 'id')) continue;
        const known = byId.get(node.seen.id);
        if (known) known.push(node);
        else byId.set(node.seen.id, [node]);
      }
    }
    return byId.get(id) ?? [];
  };
  let byKey: Map<string, Map<unknown, unknown>> | undefined;
  const anywhere = (key: string, text: unknown): { value: unknown } | undefined => {
    if (!byKey) {
      byKey = new Map();
      for (const node of shown.nodes) {
        if (!node.exotic || node.kind !== 'live' || Array.isArray(node.seen)) continue;
        for (const [k, value] of node.exotic) {
          const at = byKey.get(k) ?? new Map<unknown, unknown>();
          byKey.set(k, at);
          if (!at.has(node.seen[k])) at.set(node.seen[k], value);
        }
      }
    }
    const at = byKey.get(key);
    return at?.has(text) ? { value: at.get(text) } : undefined;
  };
  const restored = (key: string, v: string | number | boolean | null, from: readonly ShownNode[]): unknown => {
    for (const node of from) {
      const seen = node.seen as Bag;
      if (own(seen, key) && seen[key] === v && !node.kids?.has(key)) return node.exotic?.has(key) ? node.exotic.get(key) : v;
    }
    // `null` is what every value JSON has no form for reads as, so only the record itself can say which one it was.
    return v === null ? null : (anywhere(key, v)?.value ?? v);
  };

  // ── Built objects: made empty first, so they can hold each other ─────────
  const built: Array<Bag | unknown[]> = diff.built.map((b) => (b[0] === 1 ? [] : {}));
  const settle = (v: Encoded, primitive: (p: string | number | boolean | null) => unknown): unknown => {
    if (!Array.isArray(v)) return primitive(v as string | number | boolean | null);
    switch (v[0]) {
      case 'r': return shown.nodes[v[1] as number].value;
      case 'w': return built[v[1] as number];
      case 'n': return Number(v[1]);
      case 'b': return BigInt(v[1] as string);
      case 'd': return new Date(v[1] === null ? NaN : (v[1] as number));
      default: return undefined;
    }
  };
  const asIs = (p: unknown): unknown => p;
  const settlePairs = (pairs: EncodedPairs, from: readonly ShownNode[]): Array<readonly [string, unknown]> =>
    pairs.map(([key, v]) => [key, settle(v, (p) => restored(key, p, from))] as const);

  diff.built.forEach((b, n) => {
    const target = built[n];
    if (b[0] === 1) {
      b[1].forEach((v, i) => { (target as unknown[])[i] = settle(v, asIs); });
      for (const [key, value] of settlePairs(b[2], [])) setOwn(target, key, value);
      return;
    }
    const idAt = b[1].find(([key]) => key === 'id')?.[1];
    const from = recordsNamed(idAt);
    for (const [key, value] of settlePairs(b[1], from)) setOwn(target, key, value);
  });

  // ── Edits of the engine's own objects ────────────────────────────────────
  const steps: Array<(undo: Array<() => void>) => boolean> = [];
  for (const edit of diff.edits) {
    const node = shown.nodes[edit[0]];
    if (Array.isArray(node.seen)) {
      const seen = node.seen;
      const list = node.value as unknown[];
      const byText = new Map<unknown, unknown>();
      for (const [key, value] of node.exotic ?? []) {
        const text = seen[Number(key)];
        if (text !== null && !byText.has(text)) byText.set(text, value);
      }
      const next = (edit[1] as readonly Encoded[]).map((v, i) => settle(v, (p) => {
        if (seen[i] === p && i < seen.length && !node.kids?.has(String(i))) return list[i];
        return byText.has(p) ? byText.get(p) : p;
      }));
      const extra = settlePairs(edit[2] as EncodedPairs, []);
      steps.push((undo) => {
        const before = list.slice();
        undo.push(() => { refill(list, before); });
        return refill(list, next) && extra.every(([key, value]) => putKey(list, key, value, undo));
      });
    } else {
      const record = node.value;
      const sets = settlePairs(edit[1] as EncodedPairs, []);
      const gone = edit[2] as readonly string[];
      steps.push((undo) =>
        gone.every((key) => dropKey(record, key, undo)) && sets.every(([key, value]) => putKey(record, key, value, undo)));
    }
  }
  const root = settle(diff.root, asIs);

  return {
    commit() {
      const undo: Array<() => void> = [];
      let done = false;
      try {
        done = steps.every((step) => step(undo));
      } catch {
        /* a setter or a frozen value refused the edit: undone and refused below */
      }
      if (done) return root;
      // Each on its own, so one that fails does not keep the others from being undone.
      for (const back of undo.reverse()) {
        try { back(); } catch { /* the refusal below is what the caller gets */ }
      }
      throw refused(host, 'a record of the result does not accept the edit');
    },
  };
}

function refill(list: unknown[], items: readonly unknown[]): boolean {
  if (!Reflect.set(list, 'length', items.length)) return false;
  return items.every((v, i) => Reflect.set(list, i, v));
}

function putKey(target: object, key: string, value: unknown, undo: Array<() => void>): boolean {
  const before = Reflect.getOwnPropertyDescriptor(target, key);
  if (before) {
    undo.push(() => { Reflect.defineProperty(target, key, before); });
    return key === '__proto__' && 'value' in before
      ? Reflect.defineProperty(target, key, { ...before, value })
      : Reflect.set(target, key, value);
  }
  undo.push(() => { Reflect.deleteProperty(target, key); });
  return Reflect.defineProperty(target, key, { value, enumerable: true, configurable: true, writable: true });
}

function dropKey(target: object, key: string, undo: Array<() => void>): boolean {
  const before = Reflect.getOwnPropertyDescriptor(target, key);
  if (before) undo.push(() => { Reflect.defineProperty(target, key, before); });
  return Reflect.deleteProperty(target, key);
}

/** A result that holds itself has no answer to give, so it is refused by name rather than failing in the caller's encoder. */
function refuseCycle(
  shown: ShownResult,
  diff: Difference,
  editOf: ReadonlyMap<number, Difference['edits'][number]>,
  isList: (node: number) => boolean,
): void {
  const pairTargets = (pairs: EncodedPairs) => pairs.map(([, v]) => leadsTo(v));
  const childrenOf = (at: number): Array<number | undefined> => {
    if (at < 0) {
      const b = diff.built[-1 - at];
      return b[0] === 1 ? [...b[1].map(leadsTo), ...pairTargets(b[2])] : pairTargets(b[1]);
    }
    const kids = shown.nodes[at].kids;
    const edit = editOf.get(at);
    if (!edit) return kids ? [...kids.values()] : [];
    if (isList(at)) return [...(edit[1] as readonly Encoded[]).map(leadsTo), ...pairTargets(edit[2] as EncodedPairs)];
    const sets = edit[1] as EncodedPairs;
    const replaced = new Set([...(edit[2] as readonly string[]), ...sets.map(([key]) => key)]);
    return [...[...(kids ?? [])].filter(([key]) => !replaced.has(key)).map(([, child]) => child), ...pairTargets(sets)];
  };
  const root = leadsTo(diff.root);
  if (root === undefined) return;
  const open = new Set<number>([root]);
  const closed = new Set<number>();
  const stack = [{ at: root, children: childrenOf(root), next: 0 }];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.next === frame.children.length) {
      open.delete(frame.at);
      closed.add(frame.at);
      stack.pop();
      continue;
    }
    const child = frame.children[frame.next++];
    if (child === undefined || closed.has(child)) continue;
    if (open.has(child)) throw new CarryRefusal('the new ctx.result holds itself');
    open.add(child);
    stack.push({ at: child, children: childrenOf(child), next: 0 });
  }
}
