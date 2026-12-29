// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What one boot reads many times, read once: every ask of a boot is a database
 * round trip, and a hosted environment's first visitor waits for each of them.
 * A memo remembers answers read from a few named objects for the length of the
 * boot, and no longer.
 *
 * What keeps it from answering wrongly:
 *
 *  - It is on only from `kernel:ready` to `kernel:listening`. Before and after,
 *    and on a kernel that dispatches no boot-phase hook, every ask reads.
 *  - Only an answer the asker says may be kept is kept. A failed read throws to
 *    whoever waits for it and keeps nothing.
 *  - Any write to one of the objects through this engine drops everything kept,
 *    and an answer whose read was under way during that write is not kept. A
 *    write that bypasses the engine is not seen before the boot ends, so a
 *    reader told of one calls {@link dropBootReadMemo}.
 *
 * The key names the asker's question. Askers keep their own read policy, so
 * two readers never share an answer read under the other's rules.
 */
import type { PluginContext } from './types.js';

interface BootMemo {
  /** The kernel this memo is on for. */
  ctx: PluginContext;
  on: boolean;
  /** Raised by every write, so a read that began before one is not kept. */
  generation: number;
  kept: Map<string, unknown>;
  /** Reads under way since the last write: an asker that comes meanwhile waits for one instead of sending its own. */
  underWay: Map<string, Promise<unknown>>;
}

export interface BootReadMemoOptions {
  /** Which memo of the engine this is. Also the owner of its write hooks, so they come off together when the boot ends. */
  name: string;
  /** The objects its answers are read from. */
  objects: readonly string[];
}

const memos = new WeakMap<object, Map<string, BootMemo>>();

const WRITE_EVENTS = ['beforeInsert', 'afterInsert', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete'] as const;

interface MemoEngine {
  registerHook?: (event: string, handler: () => void, options?: { object?: string; packageId?: string; dispatchUnscopedMultiWrite?: boolean }) => void;
  unregisterHooksByPackage?: (packageId: string) => unknown;
}

function memoOf(engine: unknown, name: string): BootMemo | undefined {
  return engine !== null && typeof engine === 'object' ? memos.get(engine)?.get(name) : undefined;
}

function drop(memo: BootMemo): void {
  memo.generation += 1;
  memo.kept.clear();
  memo.underWay.clear();
}

/**
 * Turn a memo on for this kernel's boot (module doc). Each reader's plugin
 * asks; the first ask arms it. The write hooks are taken off at
 * `kernel:listening`, or at `kernel:shutdown` when the boot failed before it.
 * An engine that cannot say when a table is written, or cannot take the hooks
 * off again, gets no memo.
 *
 * Engine hooks and not a middleware: a middleware keyed to an object makes the
 * analytics native-SQL path decline that object (`hasObjectMiddleware`).
 */
export function armBootReadMemo(ctx: PluginContext, engine: unknown, options: BootReadMemoOptions): void {
  const { name, objects } = options;
  const target = engine as (object & MemoEngine) | null | undefined;
  if (!target || typeof target.registerHook !== 'function' || typeof target.unregisterHooksByPackage !== 'function') return;
  const held = memoOf(target, name);
  if (held?.ctx === ctx || typeof ctx?.hook !== 'function') return;
  // An engine handed to a new kernel: a boot that died half way may have left its hooks on.
  if (held) target.unregisterHooksByPackage(name);
  const memo: BootMemo = { ctx, on: false, generation: 0, kept: new Map(), underWay: new Map() };
  const ofEngine = memos.get(target) ?? new Map<string, BootMemo>();
  ofEngine.set(name, memo);
  memos.set(target, ofEngine);
  const written = (): void => drop(memo);
  ctx.hook('kernel:ready', () => {
    for (const object of objects) {
      for (const event of WRITE_EVENTS) {
        target.registerHook!(event, written, {
          object,
          packageId: name,
          // A multi-row write with no predicate reaches only a hook that asks for it, on these two events.
          ...(event === 'beforeUpdate' || event === 'beforeDelete' ? { dispatchUnscopedMultiWrite: true } : {}),
        });
      }
    }
    memo.on = true;
  });
  const off = (): void => {
    memo.on = false;
    drop(memo);
    if (memoOf(target, name) === memo) target.unregisterHooksByPackage!(name);
  };
  ctx.hook('kernel:listening', off);
  // A boot that fails on the way there never dispatches it.
  ctx.hook('kernel:shutdown', off);
}

/** Whether memo `name` keeps answers now, for an asker that reads differently when it does. */
export function isBootReadMemoOn(engine: unknown, name: string): boolean {
  return memoOf(engine, name)?.on === true;
}

/** Forget what memo `name` kept: for a write its hooks cannot see, such as another process's. */
export function dropBootReadMemo(engine: unknown, name: string): void {
  const memo = memoOf(engine, name);
  if (memo) drop(memo);
}

/** Answer `read()`, or what the same `key` was answered earlier in this boot. `keep` says whether an answer may be kept. */
export async function readOncePerBoot<T>(
  engine: unknown,
  name: string,
  key: string,
  read: () => Promise<T>,
  keep: (answer: T) => boolean = () => true,
): Promise<T> {
  const memo = memoOf(engine, name);
  if (!memo?.on) return read();
  if (memo.kept.has(key)) return memo.kept.get(key) as T;
  const sent = memo.underWay.get(key);
  if (sent) return sent as Promise<T>;
  const generation = memo.generation;
  const asked = (async () => {
    const answer = await read();
    if (memo.on && memo.generation === generation && keep(answer)) memo.kept.set(key, answer);
    return answer;
  })();
  memo.underWay.set(key, asked);
  const settled = (): void => {
    if (memo.underWay.get(key) === asked) memo.underWay.delete(key);
  };
  asked.then(settled, settled);
  return asked;
}
