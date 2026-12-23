// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The default-organization answer one boot remembers
// (`default-organization-boot-memo.ts`): when it is on, what it keeps, and
// what makes it forget.

import { describe, expect, it, vi } from 'vitest';
import type { PluginContext } from '../types.js';
import { armDefaultOrganizationBootMemo, readDefaultOrganizationOncePerBoot } from './default-organization-boot-memo.js';

const names = (answer: string | null) => answer !== null;

function rig() {
  const phases = new Map<string, Array<() => unknown>>();
  const ctx = {
    hook: (event: string, handler: () => unknown) => { phases.set(event, [...(phases.get(event) ?? []), handler]); },
  } as unknown as PluginContext;
  const hooks: Array<{ event: string; handler: () => void; object?: string; packageId?: string; dispatchUnscopedMultiWrite?: boolean }> = [];
  const engine = {
    registerHook: (event: string, handler: () => void, options?: { object?: string; packageId?: string; dispatchUnscopedMultiWrite?: boolean }) => {
      hooks.push({ event, handler, ...options });
    },
    unregisterHooksByPackage: (packageId: string) => {
      for (let i = hooks.length - 1; i >= 0; i -= 1) if (hooks[i]!.packageId === packageId) hooks.splice(i, 1);
    },
  };
  const fire = (phase: string) => { for (const handler of phases.get(phase) ?? []) handler(); };
  const write = (event: string) => { for (const h of hooks) if (h.event === event && h.object === 'sys_organization') h.handler(); };
  return { ctx, engine, hooks, fire, write };
}

describe('the default organization is read once per boot', () => {
  it('answers from the first read between kernel:ready and kernel:listening, and reads every time outside it', async () => {
    const { ctx, engine, hooks, fire } = rig();
    armDefaultOrganizationBootMemo(ctx, engine);
    armDefaultOrganizationBootMemo(ctx, engine);
    const read = vi.fn(async () => 'org_1' as string | null);
    const ask = () => readDefaultOrganizationOncePerBoot(engine, 'k', read, names);

    await ask(); await ask();
    expect(read, 'before kernel:ready').toHaveBeenCalledTimes(2);

    fire('kernel:ready');
    expect(hooks).toHaveLength(6);
    // The engine refuses the flag on any other event, and without it skips these two on a write with no predicate.
    expect(hooks.filter((h) => h.dispatchUnscopedMultiWrite).map((h) => h.event)).toEqual(['beforeUpdate', 'beforeDelete']);
    expect([await ask(), await ask(), await ask()]).toEqual(['org_1', 'org_1', 'org_1']);
    expect(read, 'during the boot').toHaveBeenCalledTimes(3);

    fire('kernel:listening');
    await ask(); await ask();
    expect(read, 'after kernel:listening').toHaveBeenCalledTimes(5);
    expect(hooks, 'the write hooks come off').toEqual([]);
  });

  it('keeps no "none yet" and no failed read, and keeps each question apart', async () => {
    const { ctx, engine, fire } = rig();
    armDefaultOrganizationBootMemo(ctx, engine);
    fire('kernel:ready');
    const read = vi.fn<() => Promise<string | null>>()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('store is gone'))
      .mockResolvedValue('org_1');
    const ask = (key = 'k') => readDefaultOrganizationOncePerBoot(engine, key, read, names);
    expect(await ask()).toBeNull();
    await expect(ask()).rejects.toThrow('store is gone');
    expect(await ask()).toBe('org_1');
    expect(await ask()).toBe('org_1');
    expect(read).toHaveBeenCalledTimes(3);
    await ask('another question');
    expect(read).toHaveBeenCalledTimes(4);
  });

  it.each(['beforeInsert', 'afterInsert', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete'])(
    'forgets at %s on sys_organization, and keeps no read that was under way', async (event) => {
      const { ctx, engine, fire, write } = rig();
      armDefaultOrganizationBootMemo(ctx, engine);
      fire('kernel:ready');
      let current = 'org_1';
      const read = vi.fn(async () => { const answer = current; await Promise.resolve(); return answer as string | null; });
      const ask = () => readDefaultOrganizationOncePerBoot(engine, 'k', read, names);
      expect(await ask()).toBe('org_1');

      current = 'org_2';
      write(event);
      const underWay = ask();
      current = 'org_3';
      write(event);
      expect(await underWay).toBe('org_2');
      expect(await ask()).toBe('org_3');
      expect(read).toHaveBeenCalledTimes(3);
    });

  it('a boot that ends before kernel:listening leaves no hook and no answer behind', async () => {
    const { ctx, engine, hooks, fire } = rig();
    armDefaultOrganizationBootMemo(ctx, engine);
    fire('kernel:ready');
    const read = vi.fn(async () => 'org_1' as string | null);
    const ask = () => readDefaultOrganizationOncePerBoot(engine, 'k', read, names);
    await ask();
    fire('kernel:shutdown');
    await ask();
    expect(read).toHaveBeenCalledTimes(2);
    expect(hooks).toEqual([]);
  });

  it('an engine handed to a new kernel after a boot that died starts over', async () => {
    const died = rig();
    armDefaultOrganizationBootMemo(died.ctx, died.engine);
    died.fire('kernel:ready');
    const read = vi.fn(async () => 'org_1' as string | null);
    const ask = () => readDefaultOrganizationOncePerBoot(died.engine, 'k', read, names);
    await ask();

    const next = rig();
    armDefaultOrganizationBootMemo(next.ctx, died.engine);
    expect(died.hooks).toEqual([]);
    await ask();
    expect(read, 'the old answer is gone').toHaveBeenCalledTimes(2);
    next.fire('kernel:ready');
    await ask(); await ask();
    expect(read, 'and the new boot remembers its own').toHaveBeenCalledTimes(3);
  });

  it('an engine that cannot take the write hooks off again gets no memo', async () => {
    const { ctx, fire } = rig();
    const engine = { registerHook: vi.fn() };
    armDefaultOrganizationBootMemo(ctx, engine);
    fire('kernel:ready');
    const read = vi.fn(async () => 'org_1' as string | null);
    await readDefaultOrganizationOncePerBoot(engine, 'k', read, names);
    await readDefaultOrganizationOncePerBoot(engine, 'k', read, names);
    expect(read).toHaveBeenCalledTimes(2);
    expect(engine.registerHook).not.toHaveBeenCalled();
  });
});
