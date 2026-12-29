/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * An action that needs a value of the page's record is refused while the host
 * says that record is still being read (`recordPending`, objectstack#44417,
 * objectstack#44494); one that needs only the id runs on the page's own. The real page is driven in `RecordDetailView`'s harness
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

describe('ActionRunner — every kind of action while the record is being read (objectstack#44494)', () => {
  const PLAIN: ActionDef = { name: 'run', type: 'script' };
  /** A runner whose `script`, `api` and `modal` handlers record what they were handed. */
  function handled(context: Record<string, unknown>) {
    const made = runnerWith(context);
    const seen = vi.fn(async (_action: ActionDef) => ({ success: true }));
    for (const type of ['script', 'api', 'modal']) made.runner.registerHandler(type, seen);
    const collect = vi.fn(async () => ({ reason: 'ok' }));
    made.runner.setParamCollectionHandler(collect);
    made.runner.setConfirmHandler(async () => true);
    return { ...made, seen, collect };
  }
  const withInput = (input: Record<string, unknown>, extra: Partial<ActionDef> = {}): ActionDef =>
    ({ ...PLAIN, actionParams: [{ name: 'a', label: 'A', type: 'text', ...input }], ...extra }) as ActionDef;

  const NEEDS: Array<[string, ActionDef]> = [
    ['a declared record write', { ...PLAIN, operation: 'update', patch: { code: 'X' } }],
    ['a modal', { name: 'm', type: 'modal', target: 'help' }],
    ['a form target with a field', { name: 'f', type: 'form', target: 'order.${record.code}' }],
    ['a param filled from the record', withInput({ defaultFromRow: true })],
    ['a dialog help text', withInput({ helpText: 'Was {{ record.code }}' })],
    ['a dialog description in its envelope', withInput({}, { description: { dialect: 'template', source: '{{record.code}}' } as never })],
    ['a dialog read', withInput({}, { preflight: { read: { url: '/api/v1/x?c=${ctx.record.code}' } } as never })],
    ['a confirmation', { ...PLAIN, confirmText: 'Close {{ record.code }}?' }],
    ['a notice condition', { ...PLAIN, confirmText: 'Sure?', notices: { old: { body: 'Old', visible: "record.code == 'C1'" } } as never }],
    ['the page after success', { ...PLAIN, onSuccess: { navigate: '/x/${ctx.record.code}' } }],
    ['`condition`', { ...PLAIN, condition: "record.code == 'C1'" }],
    ['`disabled`', { ...PLAIN, disabled: { dialect: 'cel', source: "record.code == 'none'" } as never }],
    ['`visible`', { ...PLAIN, visible: 'has(record.code)' } as ActionDef],
  ];

  it.each(NEEDS)('%s: runs and asks nothing, and says why; runs once the record is there', async (_name, def) => {
    for (const context of [LOADING, { ...STEPPING }]) {
      const { runner, seen, collect, nav, toast } = handled(context);
      const params = context.record === LEFT ? { params: { _rowRecord: LEFT } } : {};
      expect(await runner.execute({ ...def, ...params })).toEqual({ success: false, error: STILL_LOADING });
      for (const spy of [seen, collect, nav]) expect(spy).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledTimes(1);
    }
    const loaded = handled({ ...LOADED, record: { ...LOADED.record, code: 'C1' } });
    expect((await loaded.runner.execute({ ...def })).error).not.toBe(STILL_LOADING);
  });

  it('text in quotes and a host root are no record', async () => {
    const { runner, seen } = handled(LOADING);
    await runner.execute({ ...PLAIN, condition: "'record' == 'record'" });
    await runner.execute({ ...PLAIN, visible: 'features.record_lock' } as ActionDef);
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('an action that needs only the id is handed no row of the record left behind, its dialog included', async () => {
    const { runner, seen, collect, toast } = handled(STEPPING);
    const def = withInput({}, { params: { _rowRecord: LEFT }, successMessage: "Ran for {{ record.code | default:'it' }}." });
    const opened = vi.fn();
    runner.onParamDialog(def, opened);
    await runner.execute(def);
    expect(collect).toHaveBeenCalledTimes(1);
    // The listeners registered for this very def still hear its dialog.
    expect(opened.mock.calls).toEqual([[true], [false]]);
    expect(seen.mock.calls[0][0].params).toEqual({ reason: 'ok' });
    // Nor does the toast name it.
    expect(toast).toHaveBeenCalledWith('Ran for it.', expect.objectContaining({ type: 'success' }));
  });

  it('a row of its own keeps its row and its values', async () => {
    const { runner, seen } = handled(STEPPING);
    const row = { id: 'l7', code: 'L' };
    await runner.execute({ ...PLAIN, operation: 'update', params: { _rowRecord: row } });
    expect(seen.mock.calls[0][0].params).toEqual({ _rowRecord: row });
  });

  it("a list's bulk run, and an action of another object, do not wait for the page's record", async () => {
    const { runner, seen } = handled(STEPPING);
    await runner.execute({ ...PLAIN, operation: 'update', params: { _selectedIds: ['l1', 'l2'] } });
    await runner.execute({ name: 'm', type: 'modal', target: 'help', objectName: 'line' });
    expect(seen).toHaveBeenCalledTimes(2);
    expect((await runner.execute({ ...FIELD, objectName: 'line' })).error).toBe(STILL_LOADING);
  });

  it("form: this record's form, never a blank one or the one left behind", async () => {
    const form: ActionDef = { name: 'f', type: 'form', target: 'order.edit' };
    for (const context of [LOADING, STEPPING, LOADED]) {
      const { runner, nav } = runnerWith(context);
      await runner.execute(form);
      expect(nav).toHaveBeenCalledWith('/forms/order.edit?recordId=o2&recordObject=order', expect.anything());
    }
  });
});
