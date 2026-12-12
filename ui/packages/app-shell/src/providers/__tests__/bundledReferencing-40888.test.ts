/**
 * objectstack#40888 — on a record route the app bundle names the objects the
 * record page reads by name. A child the record object's own `relatedLists`
 * names is one of them: a record pointer (a text field declaring
 * `referenceVia`) points at every object, so no lookup in the bundle says it
 * points at this one, and a platform child is not bundled at all.
 */
import { describe, expect, it } from 'vitest';
import { bundledReferencing } from '../MetadataProvider';

const entry = (item: unknown) => ({ item, envelope: {} });
const bundle = (objects: Record<string, unknown>) =>
  new Map([['object', new Map(Object.entries(objects).map(([name, item]) => [name, entry(item)]))]]);

describe('bundledReferencing — the object\'s named related-list children (#40888)', () => {
  it('adds each child the relatedLists names, bare or child.field, after the lookup children', () => {
    const items = bundle({
      crm_account: { name: 'crm_account', relatedLists: ['sys_note', 'crm_contact', { list: 'sys_task.record_id' }] },
      crm_contact: { name: 'crm_contact', fields: { account: { type: 'lookup', reference: 'crm_account' } } },
    });
    const read = bundledReferencing(items as any, 'crm_account');
    expect(read).toEqual({ state: 'hit', value: ['crm_contact', 'sys_note', 'sys_task'] });
  });

  it('adds no built-in tab, stream part or the object itself (controls)', () => {
    const items = bundle({
      crm_account: { name: 'crm_account', relatedLists: ['sys_attachment', 'sys_approval_request', 'sys_activity', 'crm_account'] },
    });
    expect(bundledReferencing(items as any, 'crm_account')).toEqual({ state: 'hit', value: [] });
  });

  it('is unchanged for an object that declares no relatedLists', () => {
    const items = bundle({
      crm_account: { name: 'crm_account' },
      crm_contact: { name: 'crm_contact', fields: [{ name: 'account', type: 'master_detail', reference: 'crm_account' }] },
    });
    expect(bundledReferencing(items as any, 'crm_account')).toEqual({ state: 'hit', value: ['crm_contact'] });
  });
});
