/**
 * objectstack#45410 — the record an action was pressed on, for the page a
 * `type: 'modal'` action opens.
 */

import { describe, it, expect, vi } from 'vitest';
import { ActionRunner, actionRecordOf, statedActionRecord } from '../index';

describe('actionRecordOf', () => {
  it.each([
    ["the page's own record", { objectName: 'crm_order', record: { id: 'o1' } }, { objectName: 'crm_order', recordId: 'o1' }],
    ['the record a surface states, over the page\'s', { objectName: 'crm_account', record: { id: 'a1' }, actionRecord: { objectName: 'crm_order', recordId: 'o1' } }, { objectName: 'crm_order', recordId: 'o1' }],
    ['a numeric key, as the string the record routes take', { objectName: 'crm_order', record: { id: 0 } }, { objectName: 'crm_order', recordId: '0' }],
    ["the page's address while its record is read, never the one left behind", { objectName: 'crm_order', record: { id: 'left' }, recordId: 'o2', recordPending: true }, { objectName: 'crm_order', recordId: 'o2' }],
    ['no record: a list, a dashboard', { objectName: 'crm_order' }, undefined],
    ['no object to read the id against', { record: { id: 'o1' } }, undefined],
    ['no context', undefined, undefined],
  ])('%s', (_case, context, expected) => {
    expect(actionRecordOf(context)).toEqual(expected);
  });
});

describe('statedActionRecord', () => {
  const row = { id: 'o1' };

  it('names the record for an action that opens a page', () => {
    expect(statedActionRecord({ type: 'modal' }, 'crm_order', row)).toEqual({ actionRecord: { objectName: 'crm_order', recordId: 'o1' } });
  });

  it.each([
    ['an action that opens no page', { type: 'api' }, 'crm_order', row],
    ['a row with no id', { type: 'modal' }, 'crm_order', {}],
    ['no object', { type: 'modal' }, undefined, row],
  ])('says nothing for %s', (_case, action, objectName, record) => {
    expect(statedActionRecord(action, objectName, record)).toBeUndefined();
  });

  it('reaches the modal handler for that dispatch alone', async () => {
    const seen: unknown[] = [];
    const runner = new ActionRunner({ objectName: 'crm_account', record: { id: 'a1' } });
    runner.setModalHandler(vi.fn(async (_schema, context) => { seen.push(actionRecordOf(context)); return { success: true }; }));
    const action = { type: 'modal', target: 'pick_person' };

    await runner.execute(action, statedActionRecord(action, 'crm_order', row));
    await runner.execute(action);

    expect(seen).toEqual([{ objectName: 'crm_order', recordId: 'o1' }, { objectName: 'crm_account', recordId: 'a1' }]);
  });
});
