// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The boot read memo (`boot-read-memo.ts`). When it is on, what makes it forget
// and how it comes off are pinned through its first reader, in
// `security/default-organization-boot-memo.test.ts`; here: several memos of one
// engine, askers that come at once, and a write the hooks cannot see.

import { describe, expect, it, vi } from 'vitest';
import { armBootReadMemo, dropBootReadMemo, isBootReadMemoOn, readOncePerBoot } from './boot-read-memo.js';
import type { PluginContext } from './types.js';

function rig() {
  const phases = new Map<string, Array<() => unknown>>();
  const ctx = {
    hook: (event: string, handler: () => unknown) => { phases.set(event, [...(phases.get(event) ?? []), handler]); },
  } as unknown as PluginContext;
  const hooks: Array<{ event: string; handler: () => void; object?: string; packageId?: string }> = [];
  const engine = {
    registerHook: (event: string, handler: () => void, options?: { object?: string; packageId?: string }) => { hooks.push({ event, handler, ...options }); },
    unregisterHooksByPackage: (packageId: string) => {
      for (let i = hooks.length - 1; i >= 0; i -= 1) if (hooks[i]!.packageId === packageId) hooks.splice(i, 1);
    },
  };
  const fire = (phase: string) => { for (const handler of phases.get(phase) ?? []) handler(); };
  const write = (object: string) => { for (const h of hooks) if (h.event === 'afterInsert' && h.object === object) h.handler(); };
  return { ctx, engine, hooks, fire, write };
}

describe('a boot reads once what it asks many times', () => {
  it('each memo of an engine is dropped by its own objects alone, and all come off when the boot ends', async () => {
    const { ctx, engine, hooks, fire, write } = rig();
    armBootReadMemo(ctx, engine, { name: 'one', objects: ['a', 'b'] });
    armBootReadMemo(ctx, engine, { name: 'two', objects: ['c'] });
    expect(isBootReadMemoOn(engine, 'one')).toBe(false);
    fire('kernel:ready');
    expect(isBootReadMemoOn(engine, 'one')).toBe(true);
    expect(isBootReadMemoOn(engine, 'three'), 'one nobody armed').toBe(false);

    const read = { one: vi.fn(async () => 1), two: vi.fn(async () => 2) };
    const ask = async () => [await readOncePerBoot(engine, 'one', 'k', read.one), await readOncePerBoot(engine, 'two', 'k', read.two)];
    expect(await ask()).toEqual([1, 2]);
    write('b');
    expect(await ask()).toEqual([1, 2]);
    expect(read.one).toHaveBeenCalledTimes(2);
    expect(read.two).toHaveBeenCalledTimes(1);

    fire('kernel:listening');
    expect(hooks).toEqual([]);
    expect(isBootReadMemoOn(engine, 'one')).toBe(false);
  });

  it('askers that come while a read is under way wait for it, and after a write they read again', async () => {
    const { ctx, engine, fire, write } = rig();
    armBootReadMemo(ctx, engine, { name: 'one', objects: ['a'] });
    fire('kernel:ready');
    const answers: Array<(value: string) => void> = [];
    const read = vi.fn(() => new Promise<string>((resolve) => { answers.push(resolve); }));
    const ask = () => readOncePerBoot(engine, 'one', 'k', read);

    const before = [ask(), ask()];
    expect(read).toHaveBeenCalledTimes(1);
    write('a');
    const after = ask();
    expect(read, 'the read under way may have missed the write').toHaveBeenCalledTimes(2);
    answers[1]!('new');
    expect(await after).toBe('new');
    answers[0]!('old');
    expect(await Promise.all(before)).toEqual(['old', 'old']);
    expect(await ask(), 'the older read, ending last, is not kept').toBe('new');
  });

  it('a failed read fails for those who waited for it, and the next asker reads', async () => {
    const { ctx, engine, fire } = rig();
    armBootReadMemo(ctx, engine, { name: 'one', objects: ['a'] });
    fire('kernel:ready');
    const read = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('store is gone')).mockResolvedValue('back');
    const ask = () => readOncePerBoot(engine, 'one', 'k', read);
    const both = await Promise.allSettled([ask(), ask()]);
    expect(both.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(await ask()).toBe('back');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('drops on request, for a write its hooks cannot see', async () => {
    const { ctx, engine, fire } = rig();
    armBootReadMemo(ctx, engine, { name: 'one', objects: ['a'] });
    fire('kernel:ready');
    const read = vi.fn(async () => 1);
    await readOncePerBoot(engine, 'one', 'k', read);
    dropBootReadMemo(engine, 'one');
    dropBootReadMemo(engine, 'one that is not armed');
    await readOncePerBoot(engine, 'one', 'k', read);
    expect(read).toHaveBeenCalledTimes(2);
  });
});
