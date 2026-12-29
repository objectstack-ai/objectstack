/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A runner held for a preview runs no action of any type and says so once
 * (objectstack#46307). The page editor that uses it is driven in
 * `PagePreview.actions-46307.test.tsx`; here are the runner's edges.
 */
import { describe, it, expect, vi } from 'vitest';
import { ActionRunner, type ActionDef } from '../ActionRunner';

const SENTENCE = 'Actions run only on the real page, not in this preview.';

function wired() {
  const ran = vi.fn(async () => ({ success: true }));
  const asked = vi.fn(async () => true);
  const toast = vi.fn();
  const runner = new ActionRunner({ record: { id: 'v1', name: 'Harbor' }, objectName: 'vendor' });
  for (const type of ['api', 'flow', 'script']) runner.registerHandler(type, ran);
  runner.setModalHandler(ran);
  runner.setNavigationHandler(ran);
  runner.setConfirmHandler(asked);
  runner.setParamCollectionHandler(async () => { asked(); return {}; });
  runner.setToastHandler(toast);
  return { runner, ran, asked, toast };
}

const ACTIONS: Array<[string, ActionDef]> = [
  ['api', { name: 'a', type: 'api', target: '/api/v1/send' }],
  ['flow', { name: 'f', type: 'flow', target: 'send_flow' }],
  ['script', { name: 's', type: 'script', target: 'send' }],
  ['url', { name: 'u', type: 'url', target: '/x' }],
  ['modal', { name: 'm', type: 'modal', target: 'edit' }],
  ['navigation', { name: 'n', type: 'navigation', to: '/x' }],
];

describe('ActionRunner held for a preview (objectstack#46307)', () => {
  it.each(ACTIONS)('%s: runs on the live runner, and nothing runs or asks on the held one', async (_type, action) => {
    const { runner, ran, asked, toast } = wired();
    const held = runner.heldForPreview();
    const asking = { ...action, confirmText: 'Sure?', actionParams: [{ name: 'p', label: 'P', type: 'text' }] } as ActionDef;

    expect(await held.execute(asking)).toEqual({ success: false, error: SENTENCE });
    expect(ran).not.toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled();
    expect(toast.mock.calls).toEqual([[SENTENCE, { type: 'info' }]]);

    // The runner it was copied from is not held.
    expect((await runner.execute({ ...action })).success).toBe(true);
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it('stays held for one dispatch with a context of its own', async () => {
    const { runner, ran } = wired();
    const result = await runner.heldForPreview().execute({ type: 'api', target: '/x' }, { record: { id: 'r1' } });
    expect(result.success).toBe(false);
    expect(ran).not.toHaveBeenCalled();
  });

  it.each(['sequential', 'parallel'] as const)('says it once for a %s chain', async (mode) => {
    const { runner, ran, toast } = wired();
    const chain = ACTIONS.map(([, action]) => action);
    expect(await runner.heldForPreview().executeChain(chain, mode)).toEqual({ success: false, error: SENTENCE });
    expect(ran).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('leaves the sentence to a caller that shows the outcome itself', async () => {
    const { runner, toast } = wired();
    const held = runner.heldForPreview();
    for (const own of [{ reportsRefusal: true }, { reportsSuccess: true }]) {
      expect((await held.execute({ type: 'api', target: '/x' }, own)).error).toBe(SENTENCE);
    }
    expect(toast).not.toHaveBeenCalled();
  });

  it('answers what a surface reads to draw its actions as the live one does, and keeps its context to itself', () => {
    const { runner } = wired();
    const held = runner.heldForPreview();
    expect(held.hasParamCollectionHandler()).toBe(true);
    expect(held.getContext().record).toEqual({ id: 'v1', name: 'Harbor' });
    held.updateContext({ selectedRecords: [{ id: 'x' }] });
    expect(runner.getContext().selectedRecords).toBeUndefined();
  });
});
