// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One boot asks "which organization is it?" many times: the security
 * bootstrap, the suggestion reconcile and every settings namespace read each
 * ask, and each ask is one or two database round trips that a hosted
 * environment's first visitor waits for. This remembers the answer for the
 * length of the boot, and no longer.
 *
 * What keeps it from answering wrongly:
 *
 *  - It is on only from `kernel:ready` to `kernel:listening`. Before and after,
 *    and on a kernel that dispatches no boot-phase hook, every ask reads.
 *  - Only an answer that NAMES an organization is kept. "None yet" is read
 *    again, because the boot may create it a moment later. A failed read
 *    throws to its asker and keeps nothing.
 *  - Any write to `sys_organization` through this engine drops everything
 *    kept, and an answer whose read was under way during that write is not
 *    kept. A write that bypasses the engine is not seen before the boot ends.
 *
 * The key names the asker's question. Askers keep their own read policy, so
 * two readers of one organization never share an answer read under the other's
 * rules.
 */
import { SystemObjectName } from '@objectstack/spec/system';
import type { PluginContext } from '../types.js';

interface BootMemo {
  /** The kernel this memo is on for. */
  ctx: PluginContext;
  on: boolean;
  /** Raised by every write, so a read that began before one is not kept. */
  generation: number;
  kept: Map<string, unknown>;
}

const memos = new WeakMap<object, BootMemo>();

/** Owner of the write hooks below, so they come off together when the boot ends. */
const MEMO_HOOK_PACKAGE = 'com.objectstack.core.default-organization-boot-memo';

const WRITE_EVENTS = ['beforeInsert', 'afterInsert', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete'] as const;

interface MemoEngine {
  registerHook?: (event: string, handler: () => void, options?: { object?: string; packageId?: string; dispatchUnscopedMultiWrite?: boolean }) => void;
  unregisterHooksByPackage?: (packageId: string) => unknown;
}

/**
 * Turn the memo on for this kernel's boot (module doc). Each reader's plugin
 * asks; the first ask arms it. The write hooks are taken off at
 * `kernel:listening`, or at `kernel:shutdown` when the boot failed before it.
 * An engine that cannot say when the table is written, or cannot take the hooks
 * off again, gets no memo.
 *
 * Engine hooks and not a middleware: a middleware keyed to an object makes the
 * analytics native-SQL path decline that object (`hasObjectMiddleware`).
 */
export function armDefaultOrganizationBootMemo(ctx: PluginContext, engine: unknown): void {
  const target = engine as (object & MemoEngine) | null | undefined;
  if (!target || typeof target.registerHook !== 'function' || typeof target.unregisterHooksByPackage !== 'function') return;
  if (memos.get(target)?.ctx === ctx || typeof ctx.hook !== 'function') return;
  // An engine handed to a new kernel: a boot that died half way may have left its hooks on.
  if (memos.has(target)) target.unregisterHooksByPackage(MEMO_HOOK_PACKAGE);
  const memo: BootMemo = { ctx, on: false, generation: 0, kept: new Map() };
  memos.set(target, memo);
  const drop = (): void => {
    memo.generation += 1;
    memo.kept.clear();
  };
  ctx.hook('kernel:ready', () => {
    for (const event of WRITE_EVENTS) {
      target.registerHook!(event, drop, {
        object: SystemObjectName.ORGANIZATION,
        packageId: MEMO_HOOK_PACKAGE,
        // A multi-row write with no predicate reaches only a hook that asks for it, on these two events.
        ...(event === 'beforeUpdate' || event === 'beforeDelete' ? { dispatchUnscopedMultiWrite: true } : {}),
      });
    }
    memo.on = true;
  });
  const off = (): void => {
    memo.on = false;
    drop();
    if (memos.get(target) === memo) target.unregisterHooksByPackage!(MEMO_HOOK_PACKAGE);
  };
  ctx.hook('kernel:listening', off);
  // A boot that fails on the way there never dispatches it.
  ctx.hook('kernel:shutdown', off);
}

/** Answer `read()`, or what the same `key` was answered earlier in this boot. `names` says whether an answer may be kept. */
export async function readDefaultOrganizationOncePerBoot<T>(
  engine: unknown,
  key: string,
  read: () => Promise<T>,
  names: (answer: T) => boolean,
): Promise<T> {
  const memo = engine !== null && typeof engine === 'object' ? memos.get(engine) : undefined;
  if (!memo?.on) return read();
  if (memo.kept.has(key)) return memo.kept.get(key) as T;
  const generation = memo.generation;
  const answer = await read();
  if (memo.on && memo.generation === generation && names(answer)) memo.kept.set(key, answer);
  return answer;
}
