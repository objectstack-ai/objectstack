/**
 * objectstack#45410 — the record an action was pressed on, for the page a
 * `type: 'modal'` action opens.
 */

import { describe, it, expect } from 'vitest';
import { ActionRunner, actionRecordOf, statedActionRecord, withActionRecord, type ActionDef } from '../index';

describe('actionRecordOf', () => {
  it.each([
    ['the record the pressed surface stated', { actionRecord: { objectName: 'crm_order', recordId: 'o1' } }, { objectName: 'crm_order', recordId: 'o1' }],
    ['a numeric key, as the string the record routes take', { actionRecord: { objectName: 'crm_order', recordId: 0 as unknown as string } }, { objectName: 'crm_order', recordId: '0' }],
    ["none for the runner's own record, which any block of the page may have written", { objectName: 'crm_order', record: { id: 'o1' }, recordId: 'o1' }, null],
    ['none where the surface stated none', { objectName: 'crm_order', record: { id: 'o1' }, actionRecord: null }, null],
    ['none with no object to read the id against', { actionRecord: { objectName: '', recordId: 'o1' } }, null],
    ['none with no context', undefined, null],
  ])('%s', (_case, context, expected) => {
    expect(actionRecordOf(context)).toEqual(expected);
  });
});

describe('statedActionRecord', () => {
  const modal: ActionDef = { type: 'modal', target: 'pick_person' };
  const o1 = { actionRecord: { objectName: 'crm_order', recordId: 'o1' } };
  const none = { actionRecord: null };

  it.each<[string, ActionDef, string | undefined, unknown, unknown]>([
    ['the row', modal, 'crm_order', { id: 'o1' }, o1],
    ['a row keyed by `_id`', modal, 'crm_order', { _id: 'o1' }, o1],
    ['the row, for the older `actionType` spelling', { type: '', actionType: 'modal' }, 'crm_order', { id: 'o1' }, o1],
    ['the row, for a page opened by a chained action', { type: 'api', chain: [modal] }, 'crm_order', { id: 'o1' }, o1],
    ['the row, for a page opened after a failure', { type: 'api', onFailure: modal }, 'crm_order', { id: 'o1' }, o1],
    ['none for a row with no id', modal, 'crm_order', {}, none],
    ['none for a row of no object', modal, undefined, { id: 'o1' }, none],
    ['nothing at all for an action that opens no page', { type: 'api' }, 'crm_order', { id: 'o1' }, undefined],
  ])('states %s', (_case, action, objectName, record, expected) => {
    expect(statedActionRecord(action, objectName, record)).toEqual(expected);
  });

  it('reaches the modal handler for that dispatch alone, chained pages included', async () => {
    const seen: unknown[] = [];
    const runner = new ActionRunner({ objectName: 'crm_account', record: { id: 'a1' } });
    runner.registerHandler('api', async () => ({ success: true }));
    runner.setModalHandler(async (_schema, context) => { seen.push(actionRecordOf(context)); return { success: true }; });
    const chained: ActionDef = { type: 'api', target: '/x', chain: [modal] };

    await runner.execute(modal, statedActionRecord(modal, 'crm_order', { id: 'o1' }));
    await runner.execute(chained, statedActionRecord(chained, 'crm_order', { id: 'o1' }));
    await runner.execute(modal);

    expect(seen).toEqual([o1.actionRecord, o1.actionRecord, null]);
  });
});

describe('withActionRecord', () => {
  it('leaves the record a surface already stated', () => {
    const stated = { actionRecord: null, reportsRefusal: true };
    expect(withActionRecord({ type: 'modal' }, { objectName: 'crm_order', recordId: 'o1' }, stated)).toBe(stated);
  });
});
