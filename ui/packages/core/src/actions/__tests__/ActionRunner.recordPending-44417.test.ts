/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A navigation whose target reads a field of the page's record is refused
 * while the host says that record is still being read (`recordPending`,
 * objectstack#44417). The real page is driven in `RecordDetailView`'s harness
 * suite; here are the runner's edges.
 */
import { describe, it, expect, vi } from 'vitest';
import { ActionRunner, type ActionContext, type ActionDef } from '../ActionRunner';

const STILL_LOADING = 'This record is still loading. Try again in a moment.';

/** `ActionProvider`'s shape: the flat keys plus their `ctx` mirror. */
function runnerWith(context: Record<string, unknown>) {
  const runner = new ActionRunner({ ...context, ctx: { ...context } });
  const nav = vi.fn();
  const toast = vi.fn();
  runner.setNavigationHandler(nav);
  runner.setToastHandler(toast);
  return { runner, nav, toast };
}
const LOADING = { objectName: 'order', recordId: 'o2', record: {}, recordPending: true };
const LEFT = { id: 'o1', code: 'C1', owner: { id: 'u1' } };
/** A step from `o1` to `o2`: `record` is still the one left behind. */
const STEPPING = { ...LOADING, record: LEFT };
const LOADED = { objectName: 'order', recordId: 'o2', record: { id: 'o2', code: 'C2', note: '' } };

const FIELD: ActionDef = { name: 'by_code', type: 'url', target: '/x?c=${ctx.record.code}' };
const ID: ActionDef = { name: 'by_id', type: 'url', target: '/x/${ctx.recordId}' };

describe('ActionRunner — a target that reads a record still being read (objectstack#44417)', () => {
  it.each<[string, ActionDef]>([
    ['url', FIELD],
    ['url in a new tab', { ...FIELD, openIn: 'new-tab' }],
    ['url by its redirect', { name: 'r', type: 'url', redirect: '/x?c=${ctx.record.code}' }],
    ['navigation', { name: 'n', type: 'navigation', to: '/x?c=${ctx.record.code}' } as ActionDef],
    ['a typeless navigate block', { name: 'b', navigate: { to: '/x?c=${ctx.record.code}' } } as unknown as ActionDef],
    ['the evaluator spelling', { ...FIELD, target: '/x?c=${record.code}' }],
  ])('%s opens nothing, on a first load and on a step', async (_name, def) => {
    for (const context of [LOADING, STEPPING]) {
      const { runner, nav, toast } = runnerWith(context);
      expect(await runner.execute(def)).toEqual({ success: false, error: STILL_LOADING });
      expect(nav).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledWith(STILL_LOADING, expect.objectContaining({ type: 'error' }));
    }
  });

  it('asks the translator by its key', async () => {
    const { runner } = runnerWith(LOADING);
    const translate = vi.fn(() => '此记录仍在加载');
    runner.setTranslator(translate);
    expect((await runner.execute(FIELD)).error).toBe('此记录仍在加载');
    expect(translate).toHaveBeenCalledWith('actions.recordStillLoading', { defaultValue: STILL_LOADING });
  });

  it('refuses before the confirmation and the param dialog', async () => {
    const { runner } = runnerWith(LOADING);
    const confirm = vi.fn(async () => true);
    const collect = vi.fn(async () => ({}));
    runner.setConfirmHandler(confirm);
    runner.setParamCollectionHandler(collect);
    await runner.execute({ ...FIELD, confirmText: 'Sure?', actionParams: [{ name: 'a', label: 'A', type: 'text' }] } as ActionDef);
    expect(confirm).not.toHaveBeenCalled();
    expect(collect).not.toHaveBeenCalled();
  });

  it('a target that reads no field of the record opens, `param.record…` included', async () => {
    const { runner, nav } = runnerWith(LOADING);
    await runner.execute(ID);
    await runner.execute({ ...FIELD, target: '/x?r=${param.record.code}', params: { record: { code: 'P' } } });
    expect(nav.mock.calls.map(([to]) => to)).toEqual(['/x/o2', '/x?r=P']);
  });

  it('a loaded record: the field, and an empty text for an empty one', async () => {
    const { runner, nav } = runnerWith(LOADED);
    await runner.execute(FIELD);
    await runner.execute({ ...FIELD, target: '/x?n=${ctx.record.note}' });
    expect(nav.mock.calls.map(([to]) => to)).toEqual(['/x?c=C2', '/x?n=']);
  });

  it('the record left behind, stashed as a row by the header, is not the dispatch\'s row', async () => {
    const { runner, nav } = runnerWith(STEPPING);
    // The header's row may hold fewer fields: those the reader may not see are off it.
    for (const row of [LEFT, { id: 'o1', owner: { id: 'u1' } }]) {
      await runner.execute({ ...ID, params: { _rowRecord: row } });
      expect(nav).toHaveBeenLastCalledWith('/x/o2', expect.anything());
      expect((await runner.execute({ ...FIELD, params: { _rowRecord: row } })).error).toBe(STILL_LOADING);
    }
  });

  it("a row of its own is read whatever the page is doing, one that shares the left record's id included", async () => {
    for (const context of [LOADING, STEPPING]) {
      const { runner, nav } = runnerWith(context);
      for (const row of [{ id: 'l7', code: 'L' }, { id: 'o1', code: 'L' }]) {
        await runner.execute({ ...FIELD, target: '/x/${ctx.recordId}?c=${ctx.record.code}', params: { _rowRecord: row } });
        expect(nav).toHaveBeenLastCalledWith(`/x/${row.id}?c=L`, expect.anything());
      }
    }
  });

  it("a call that brings its own record drops the page's `recordId` and `recordPending`", async () => {
    const { runner, nav } = runnerWith(LOADING);
    const seen = vi.fn(async (_action: ActionDef, _ctx?: ActionContext) => ({ success: true }));
    runner.registerHandler('api', seen);
    const own = { record: { id: 'l7', code: 'L' }, objectName: 'line' };
    await runner.execute({ ...FIELD, target: '/x/${ctx.recordId}?c=${record.code}' }, own);
    expect(nav).toHaveBeenLastCalledWith('/x/l7?c=L', expect.anything());
    await runner.execute({ name: 'a', type: 'api', target: '/y' }, own);
    const context = seen.mock.calls[0][1]!;
    for (const bag of [context, context.ctx]) {
      expect(bag).not.toHaveProperty('recordId');
      expect(bag).not.toHaveProperty('recordPending');
    }
  });
});
