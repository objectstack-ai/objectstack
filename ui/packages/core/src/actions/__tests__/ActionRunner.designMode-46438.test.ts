/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A runner held while its app is in Design mode runs nothing but what opens an
 * address, says so once, and is as before when the mode is left
 * (objectstack#46438). The app that turns the mode on is driven in app-shell;
 * here are the runner's edges.
 */
import { describe, it, expect, vi } from 'vitest';
import { ActionRunner, type ActionDef } from '../ActionRunner';

const SENTENCE = 'This action doesn’t run in Design mode.';

function wired() {
  const ran = vi.fn(async () => ({ success: true }));
  const asked = vi.fn(async () => true);
  const toast = vi.fn();
  const went = vi.fn();
  const runner = new ActionRunner({ record: { id: 'v1', name: 'Harbor' }, objectName: 'vendor' });
  for (const type of ['api', 'flow', 'script', 'form', 'host_type']) runner.registerHandler(type, ran);
  runner.setModalHandler(ran);
  runner.setNavigationHandler(went);
  runner.setConfirmHandler(asked);
  runner.setParamCollectionHandler(async () => { asked(); return {}; });
  runner.setToastHandler(toast);
  return { runner, ran, asked, toast, went };
}

const HELD: Array<[string, ActionDef]> = [
  ['api', { name: 'a', type: 'api', target: '/api/v1/send' }],
  ['flow', { name: 'f', type: 'flow', target: 'send_flow' }],
  ['script', { name: 's', type: 'script', target: 'send' }],
  ['modal', { name: 'm', type: 'modal', target: 'edit' }],
  ['form', { name: 'o', type: 'form', target: 'edit' }],
  ['a type the host registered', { name: 'h', type: 'host_type', target: 'x' }],
  ['a def with no type whose name the host registered, its address aside', { name: 'host_type', navigate: { to: '/x' } } as ActionDef],
  ['a def with no type named as a built-in type, its address aside', { name: 'api', navigate: { to: '/x' } } as ActionDef],
];
const NAVIGATING: Array<[string, ActionDef]> = [
  ['url', { name: 'u', type: 'url', target: '/x' }],
  ['navigation', { name: 'n', type: 'navigation', to: '/x' }],
  ['a def with no type that names an address', { name: 'd', navigate: { to: '/x' } } as ActionDef],
];
const asking = (action: ActionDef) =>
  ({ ...action, confirmText: 'Sure?', actionParams: [{ name: 'p', label: 'P', type: 'text' }] }) as ActionDef;

describe('ActionRunner held in Design mode (objectstack#46438)', () => {
  it.each(HELD)('%s: neither runs nor asks while held, and runs once let go', async (_type, action) => {
    const { runner, ran, asked, toast } = wired();
    runner.holdForDesignMode(true);
    expect(await runner.execute(asking(action))).toEqual({ success: false, error: SENTENCE });
    expect(ran).not.toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled();
    expect(toast.mock.calls).toEqual([[SENTENCE, { type: 'info' }]]);

    runner.holdForDesignMode(false);
    expect((await runner.execute({ ...action })).success).toBe(true);
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it.each(NAVIGATING)('%s: still goes to its address', async (_type, action) => {
    const { runner, toast, went } = wired();
    runner.holdForDesignMode(true);
    expect((await runner.execute(action)).success).toBe(true);
    expect(went.mock.calls[0]?.[0]).toBe('/x');
    expect(toast).not.toHaveBeenCalled();
  });

  it('holds an address opened after an update: that is a write', async () => {
    const { runner, went } = wired();
    runner.holdForDesignMode(true);
    const result = await runner.execute({ name: 'w', type: 'url', target: '/x', operation: 'update', patch: { done: true } } as ActionDef);
    expect(result).toEqual({ success: false, error: SENTENCE });
    expect(went).not.toHaveBeenCalled();
  });

  it('stays held for one dispatch with a context of its own', async () => {
    const { runner, ran } = wired();
    runner.holdForDesignMode(true);
    expect((await runner.execute({ type: 'api', target: '/x' }, { record: { id: 'r1' } })).error).toBe(SENTENCE);
    expect(ran).not.toHaveBeenCalled();
  });

  it.each(['sequential', 'parallel'] as const)('holds a %s chain whole, its address too, and says it once', async (mode) => {
    const { runner, ran, went, toast } = wired();
    runner.holdForDesignMode(true);
    const chain = [...NAVIGATING, ...HELD].map(([, action]) => action);
    expect(await runner.executeChain(chain, mode)).toEqual({ success: false, error: SENTENCE });
    expect(ran).not.toHaveBeenCalled();
    expect(went).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('leaves the sentence to a caller that shows the outcome itself', async () => {
    const { runner, toast } = wired();
    runner.holdForDesignMode(true);
    for (const own of [{ reportsRefusal: true }, { reportsSuccess: true }]) {
      expect((await runner.execute({ type: 'api', target: '/x' }, own)).error).toBe(SENTENCE);
    }
    expect(toast).not.toHaveBeenCalled();
  });

  it('a preview\'s copy holds every action still, and says the preview\'s own sentence', async () => {
    const { runner, went } = wired();
    runner.holdForDesignMode(true);
    const result = await runner.heldForPreview().execute({ type: 'url', target: '/x' });
    expect(result).toEqual({ success: false, error: 'Actions run only on the real page, not in this preview.' });
    expect(went).not.toHaveBeenCalled();
  });
});
