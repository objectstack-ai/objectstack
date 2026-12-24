// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44353] What the rule hooks tell the engine their grants depend on: every
 * criteria and recipient column of an object's rules, or `undefined` when a
 * rule depends on more than the record itself. The engine recomputes a pending
 * roll-up before each access check unless this answer clears it, so an answer
 * that names too little lets a batch keep access a rule has ended.
 */

import { describe, it, expect, vi } from 'vitest';
import { SharingRuleService } from './sharing-rule-service.js';
import { bindRuleHooks } from './rule-hooks.js';

type Row = Record<string, unknown>;

const stored = (over: Row = {}): Row => ({
  id: 'srule_1', name: 'r', object_name: 'order', criteria_json: '{"region":"north"}', recipient_type: 'user', recipient_id: 'u1', access_level: 'edit', active: true, ...over,
});
const declared = (over: Row = {}): Row => ({
  name: 'd', label: 'D', description: null, object: 'order', criteria: { stage: 'open' }, recipientType: 'position', recipientId: 'p', accessLevel: 'read', active: true, ...over,
});

function serviceOver(rows: Row[], declarations: Row[] = []) {
  const find = vi.fn(async (_object: string, options: { where: Row }) => rows.filter((row) => row.object_name === options.where.object_name));
  const service = new SharingRuleService({
    engine: { find } as never, sharing: {} as never, declaredRules: { list: async () => declarations } as never,
  });
  return { service, find };
}
const readsOf = (criteria: unknown) => serviceOver([stored({ criteria_json: JSON.stringify(criteria) })]).service.accessReadsOf('order');

describe('[#44353] SharingRuleService.accessReadsOf', () => {
  it('answers the criteria of every active rule, and the column a field rule names', async () => {
    const { service, find } = serviceOver(
      [stored(), stored({ criteria_json: '{"id":{"$ne":""}}', recipient_type: 'field', recipient_id: 'approver' }),
        stored({ criteria_json: '{"total":1}', active: false }), stored({ object_name: 'other', criteria_json: '{"total":2}' })],
      [declared(), declared({ criteria: { total: 3 }, active: false }), declared({ object: 'other', criteria: { total: 4 } })],
    );
    expect(await service.accessReadsOf('order')).toEqual([{ region: 'north' }, { id: { $ne: '' } }, 'approver', { stage: 'open' }]);
    // Asked once per batch by a caller who waits: one read, whatever the rules are.
    expect(find).toHaveBeenCalledTimes(1);
  });

  it('answers nothing for an object without a rule', async () => {
    expect(await serviceOver([]).service.accessReadsOf('order')).toEqual([]);
  });

  it.each<[unknown]>([
    [{ $and: [{ region: 'a.b' }, { $or: [{ total: { $gt: 5 } }, { $not: { owner: null } }] }] }],
    [{ region: { $in: ['a.b', 'c'] } }],
    [{ total: { $lt: { $field: 'limit' } } }],
    [[['region', '=', 'north'], ['total', '>', 5]]],
    [{}],
  ])('%j is the record\'s own', async (criteria) => {
    expect(await readsOf(criteria)).toEqual([criteria]);
  });

  it.each<[string, unknown]>([
    ['a path', { 'account.region': 'north' }],
    ['a path in a list', [['account.region', '=', 'north']]],
    ['a related record', { $or: [{ stage: 'open' }, { account: { region: 'north' } }] }],
    ['a related record beneath an operator', { lines: { $some: { amount: 5 } } }],
    ['a comparand on a related record', { total: { $lt: { $field: 'account.limit' } } }],
    ['a search over any text', { $search: 'north' }],
    ['the clock', { closed_at: { $lt: { $now: 0 } } }],
    ['a placeholder', { owner: '{current_user_id}' }],
    ['a day', { due: { $lt: '2030-01-01' } }],
    ['a scalar', 5],
    ['null', null],
  ])('%s decides by more than the record', async (_name, criteria) => {
    expect(await readsOf(criteria)).toBeUndefined();
  });

  it('one rule that cannot be read is enough, stored or declared', async () => {
    expect(await serviceOver([stored(), stored({ criteria_json: 'record.region ==' })]).service.accessReadsOf('order')).toBeUndefined();
    expect(await serviceOver([stored()], [declared({ criteria: { 'account.region': 'x' } })]).service.accessReadsOf('order')).toBeUndefined();
  });

  it('a failed read is thrown, never answered as no rule', async () => {
    const { service, find } = serviceOver([]);
    find.mockRejectedValue(new Error('no connection'));
    await expect(service.accessReadsOf('order')).rejects.toThrow('no connection');
  });
});

describe('[#44353] bindRuleHooks', () => {
  it('gives the answer on every hook of the object, read when asked and not at the bind', async () => {
    const { service, find } = serviceOver([stored()]);
    const hooks: Array<{ event: string; accessReads?: () => Promise<unknown> }> = [];
    bindRuleHooks({
      registerHook: (event: string, _handler: unknown, options: Row) => { hooks.push({ event, ...options }); },
      unregisterHooksByPackage: () => 0,
    } as never, service, [{ object_name: 'order', active: true }]);
    expect(find).not.toHaveBeenCalled();
    expect(hooks.map((hook) => hook.event).sort()).toEqual(['afterDelete', 'afterInsert', 'afterUpdate', 'beforeDelete', 'beforeUpdate']);
    for (const hook of hooks) expect(await hook.accessReads!()).toEqual([{ region: 'north' }]);
  });
});
