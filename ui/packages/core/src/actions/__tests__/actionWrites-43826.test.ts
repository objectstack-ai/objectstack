/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43826 — an action that ran on the server is told to who holds
 * data read earlier, whatever `refreshAfter` says and whatever it answered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionRunner } from '../ActionRunner';
import { subscribeActionWrites } from '../actionWrites';

const heard = vi.fn();
let stop: () => void;
beforeEach(() => { heard.mockClear(); stop = subscribeActionWrites(heard); });
afterEach(() => stop());

function run(type: string, handler: () => Promise<unknown>, over: Record<string, unknown> = {}) {
  const runner = new ActionRunner({});
  runner.setConfirmHandler(async () => over.confirmed !== false);
  runner.registerHandler(type, handler as never);
  return runner.execute({ name: 'close', type, target: '/close', ...over } as never);
}

describe('an action that ran on the server', () => {
  it.each(['script', 'api', 'flow'])('a %s action is heard of once, with refreshAfter false', async (type) => {
    await run(type, async () => ({ success: true, reload: false }), { refreshAfter: false });
    expect(heard).toHaveBeenCalledTimes(1);
    // objectstack#44385 — it has its own refresh, so nobody is asked to read again for it.
    expect(heard).toHaveBeenCalledWith({});
  });

  it('one that failed, or threw, is heard of too: it may have written first', async () => {
    await run('api', async () => ({ success: false, error: 'timeout' }));
    await run('api', async () => { throw new Error('no answer'); }).catch(() => undefined);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('a typeless one that names an endpoint, and a declared field write, are heard of', async () => {
    const runner = new ActionRunner({});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } })));
    await runner.execute({ name: 'legacy', endpoint: '/close' } as never);
    await run('script', async () => ({ success: true }), { operation: 'update', patch: { done: true } });
    vi.unstubAllGlobals();
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it.each(['crud_success', 'delete', 'navigate_edit'])('CONTROL: %s, a name the console registered: the data source tells of its own write', async (type) => {
    await run(type, async () => ({ success: true }));
    expect(heard).not.toHaveBeenCalled();
  });

  it.each(['url', 'navigation', 'modal', 'form'])('CONTROL: a %s action runs nothing there', async (type) => {
    await run(type, async () => ({ success: true }));
    expect(heard).not.toHaveBeenCalled();
  });

  it('CONTROL: one the reader did not confirm never ran', async () => {
    await run('api', async () => ({ success: true }), { confirmText: 'Close it?', confirmed: false });
    expect(heard).not.toHaveBeenCalled();
  });

  it('nobody is told after they stop listening', async () => {
    stop();
    await run('api', async () => ({ success: true }));
    expect(heard).not.toHaveBeenCalled();
  });
});
