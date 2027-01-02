// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48372] `reference_owner_cannot_read` at the engine: which values are
 * judged, how often a person is asked about, and what an answer that cannot be
 * had does. The doors over the real security plugin are pinned in
 * `packages/qa/dogfood/test/owner-cannot-read-48372.dogfood.test.ts`.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { askingOwnersOnce } from '@objectstack/core';
import { ObjectQL } from './engine.js';
import { namesAnotherOwner, organizationsOfOwnedRows } from './owner-object-read-check.js';

const text = (name: string) => ({ name, label: name, type: 'text' as const });
const user = { name: 'sys_user', label: 'User', fields: { name: text('name'), banned: { name: 'banned', label: 'Banned', type: 'boolean' as const } } };
const deal = {
  name: 'ocr_deal', label: 'Deal',
  fields: { name: text('name'), owner_id: { name: 'owner_id', label: 'Owner', type: 'lookup' as const, reference: 'sys_user' } },
};
/** Rows in a map, equality filters only: what these writes read. */
function stubDriver(): any {
  const tables = new Map<string, Map<string, any>>();
  const table = (name: string) => tables.get(name) ?? tables.set(name, new Map()).get(name)!;
  const fits = (row: any, where: any) => Object.entries(where ?? {}).every(([k, v]: [string, any]) =>
    k.startsWith('$') || (Array.isArray(v?.$in) ? v.$in.includes(row[k]) : row[k] === (v?.$eq ?? v)));
  let next = 0;
  return {
    name: 'stub', version: '0.0.0', supports: { transactions: true },
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async beginTransaction() { return {}; }, async commit() {}, async rollback() {},
    async find(name: string, ast: any) {
      const rows = [...table(name).values()].filter((row) => fits(row, ast?.where));
      return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
    },
    async findOne(name: string, ast: any) { return [...table(name).values()].find((row) => fits(row, ast?.where)) ?? null; },
    async count(name: string, ast: any) { return (await this.find(name, ast)).length; },
    async create(name: string, data: any) { const row = { ...data, id: data.id ?? `r${next += 1}` }; table(name).set(row.id, row); return row; },
    async bulkCreate(name: string, rows: any[]) { return Promise.all(rows.map((row) => this.create(name, row))); },
    async update(name: string, id: string, data: any) { const row = { ...table(name).get(id), ...data, id }; table(name).set(id, row); return row; },
    async updateMany(name: string, ast: any, data: any) { const rows = await this.find(name, { where: ast?.where }); for (const row of rows) await this.update(name, row.id, data); return rows.length; },
    async delete(name: string, id: string) { return table(name).delete(id); },
  };
}
const SYS = { context: { isSystem: true } } as any;
/** What a person's grants are resolved from; empty here, since the stub service answers by name. */
const GRANT_TABLES = ['sys_member', 'sys_user_position', 'sys_user_permission_set', 'sys_position_permission_set', 'sys_position', 'sys_permission_set'];
const ALICE = { context: { userId: 'u_alice' } } as any;
const SLOT = Symbol.for('objectstack.objectql.securityServiceSource');

describe('[#48372] an owner who may not read the object, at the engine', () => {
  let engine: ObjectQL;
  let canReadObject: ReturnType<typeof vi.fn>;
  let warn: ReturnType<typeof vi.fn>;
  const wire = (source: unknown) => { (engine as any)[SLOT] = source; };
  const codeOf = async (write: Promise<unknown>) => {
    try { await write; return 'stored'; } catch (e: any) { return e.fields?.[0]?.code ?? e; }
  };

  beforeEach(async () => {
    warn = vi.fn();
    const logger = { debug() {}, info() {}, error() {}, warn, child() { return logger; } } as any;
    engine = new ObjectQL({ logger });
    engine.registerDriver(stubDriver(), true);
    await engine.init();
    engine.registry.registerObject(user as any);
    engine.registry.registerObject(deal as any);
    for (const name of GRANT_TABLES) engine.registry.registerObject({ name, label: name, fields: { user_id: text('user_id'), organization_id: text('organization_id') } } as any);
    for (const id of ['u_alice', 'u_blind', 'u_reader']) await engine.insert('sys_user', { id, name: id }, SYS);
    canReadObject = vi.fn(async (_object: string, person: any) => person.userId !== 'u_blind');
    wire(() => ({ getReadFilter: async () => null, canReadObject }));
    warn.mockClear();
  });

  it('asks the security service for the right to the object, as a grant, about the person named', async () => {
    expect(await codeOf(engine.insert('ocr_deal', { name: 'a', owner_id: 'u_blind' }, ALICE))).toBe('reference_owner_cannot_read');
    expect(await codeOf(engine.insert('ocr_deal', { name: 'b', owner_id: 'u_reader' }, ALICE))).toBe('stored');
    expect(canReadObject.mock.calls.map(([object, person, how]) => [object, person.userId, how])).toEqual([
      ['ocr_deal', 'u_blind', { byGrant: true }], ['ocr_deal', 'u_reader', { byGrant: true }],
    ]);
  });

  it('an update inside a transaction is judged like one outside', async () => {
    const row: any = await engine.insert('ocr_deal', { id: 'd1', name: 'a', owner_id: 'u_alice' }, SYS);
    const hand = (owner_id: string, options: any) => engine.update('ocr_deal', { id: row.id, owner_id }, options);
    expect(await codeOf(hand('u_blind', ALICE))).toBe('reference_owner_cannot_read');
    expect(await codeOf(engine.transaction((trx: any) => hand('u_blind', { context: { ...ALICE.context, ...trx } }), ALICE.context))).toBe('reference_owner_cannot_read');
    expect((await engine.findOne('ocr_deal', { where: { id: 'd1' }, ...SYS }))?.owner_id).toBe('u_alice');
  });

  it('an owner a before hook puts in an update is the app\'s: beside the change, or in the place of the one that was sent', async () => {
    await engine.insert('ocr_deal', { id: 'd1', name: 'a', owner_id: 'u_alice' }, SYS);
    engine.registerHook('beforeUpdate', async (ctx: any) => {
      if (String(ctx.input.data.name).startsWith('derived')) ctx.input.data.owner_id = 'u_blind';
    }, { object: 'ocr_deal' } as any);
    const sends: Array<[Record<string, unknown>, Record<string, unknown>]> = [
      [{ id: 'd1', name: 'derived 1' }, ALICE],
      [{ id: 'd1', name: 'derived 2', owner_id: 'u_reader' }, ALICE],
      [{ name: 'derived 3' }, { ...ALICE, where: { id: { $in: ['d1'] } }, multi: true }],
    ];
    for (const [data, options] of sends) {
      await engine.update('ocr_deal', { id: 'd1', owner_id: 'u_alice' }, SYS);
      expect(await codeOf(engine.update('ocr_deal', data, options as any)), String(data.name)).toBe('stored');
      expect((await engine.findOne('ocr_deal', { where: { id: 'd1' }, ...SYS }))?.owner_id, String(data.name)).toBe('u_blind');
    }
    await engine.update('ocr_deal', { id: 'd1', owner_id: 'u_alice' }, SYS);
    expect(await codeOf(engine.update('ocr_deal', { id: 'd1', name: 'sent', owner_id: 'u_blind' }, ALICE))).toBe('reference_owner_cannot_read');
  });

  it('a hook that writes the sent owner back changes nothing: one record, by condition and the preview all refuse the person sent', async () => {
    await engine.insert('ocr_deal', { id: 'd1', name: 'a', owner_id: 'u_alice' }, SYS);
    engine.registerHook('beforeUpdate', async (ctx: any) => {
      const { data } = ctx.input;
      if (data.name === 'echoed') ctx.input.data = { ...data, owner_id: `${data.owner_id}` };
      if (data.name === 'replaced') data.owner_id = 'u_blind';
    }, { object: 'ocr_deal' } as any);
    const byCondition = { ...ALICE, where: { id: { $in: ['d1'] } }, multi: true };
    for (const name of ['echoed', 'plain']) {
      expect(await codeOf(engine.update('ocr_deal', { id: 'd1', name, owner_id: 'u_blind' }, ALICE)), name).toBe('reference_owner_cannot_read');
      expect(await codeOf(engine.update('ocr_deal', { name, owner_id: 'u_blind' }, byCondition as any)), name).toBe('reference_owner_cannot_read');
    }
    wire(() => ({ getReadFilter: async () => null, canReadObject, getEffectiveObjectPermissions: async () => ({ ocr_deal: { allowTransfer: true } }) }));
    const previewed = async (data: Record<string, unknown>) =>
      ((await engine.validate('ocr_deal', { id: 'd1', ...data }, { mode: 'update', ...ALICE } as any)) as any).results[0].errors?.[0]?.code;
    expect(await previewed({ name: 'echoed', owner_id: 'u_blind' })).toBe('reference_owner_cannot_read');
    expect(await previewed({ name: 'replaced', owner_id: 'u_reader' })).toBeUndefined();
    expect(await codeOf(engine.update('ocr_deal', { name: 'replaced', owner_id: 'u_reader' }, byCondition as any))).toBe('stored');
  });

  it('a list of rows in one insert, and the writes of one door, ask about a person once', async () => {
    await engine.insert('ocr_deal', ['a', 'b', 'c'].map((name) => ({ name, owner_id: 'u_reader' })), ALICE);
    expect(canReadObject).toHaveBeenCalledTimes(1);
    canReadObject.mockClear();
    await askingOwnersOnce(async () => {
      for (const name of ['d', 'e', 'f']) await engine.insert('ocr_deal', { name, owner_id: 'u_reader' }, ALICE);
    });
    expect(canReadObject).toHaveBeenCalledTimes(1);
  });

  it('a check that cannot run refuses nothing and warns, and is asked again for the next record of the door', async () => {
    wire(() => { throw new Error('security is down'); });
    await askingOwnersOnce(async () => {
      expect(await codeOf(engine.insert('ocr_deal', { name: 'a', owner_id: 'u_blind' }, ALICE))).toBe('stored');
      expect(warn.mock.calls.some(([message]) => String(message).includes('whether the new owner may read'))).toBe(true);
      wire(() => ({ getReadFilter: async () => null, canReadObject }));
      expect(await codeOf(engine.insert('ocr_deal', { name: 'b', owner_id: 'u_blind' }, ALICE))).toBe('reference_owner_cannot_read');
    });
  });

  it('a preview asks only where the caller holds the transfer grant the write needs first, and asks for the grant once per door', async () => {
    const granted = vi.fn(async () => ({ ocr_deal: { allowTransfer: false } }) as any);
    wire(() => ({ getReadFilter: async () => null, canReadObject, getEffectiveObjectPermissions: granted }));
    const previewed = async () => {
      const { results } = await engine.validate('ocr_deal', { name: 'a', owner_id: 'u_blind' }, { mode: 'insert', ...ALICE }) as any;
      return results[0].errors?.[0]?.code;
    };
    await askingOwnersOnce(async () => { expect([await previewed(), await previewed()]).toEqual([undefined, undefined]); });
    expect(granted).toHaveBeenCalledTimes(1);
    expect(canReadObject).not.toHaveBeenCalled();
    granted.mockResolvedValue({ ocr_deal: { allowTransfer: true } });
    expect(await previewed()).toBe('reference_owner_cannot_read');
    granted.mockRejectedValue(new Error('the grants could not be read'));
    expect(await previewed()).toBeUndefined();
  });

  it('a host without a security service restricts nothing, and nothing is logged', async () => {
    wire(undefined);
    expect(await codeOf(engine.insert('ocr_deal', { name: 'a', owner_id: 'u_blind' }, ALICE))).toBe('stored');
    expect(warn.mock.calls.filter(([message]) => String(message).includes('new owner'))).toEqual([]);
  });

  it('judges the caller\'s own value for `owner_id`, never the caller, a substitute or a system write', () => {
    const caller = { userId: 'u_alice' };
    expect(namesAnotherOwner('owner_id', 'u_bob', { owner_id: 'u_bob' }, caller)).toBe(true);
    expect(namesAnotherOwner('assignee', 'u_bob', { assignee: 'u_bob' }, caller)).toBe(false);
    expect(namesAnotherOwner('owner_id', 'u_alice', { owner_id: 'u_alice' }, caller)).toBe(false);
    expect(namesAnotherOwner('owner_id', 'u_bob', { owner_id: 'u_carol' }, caller)).toBe(false);
    expect(namesAnotherOwner('owner_id', 'u_bob', { owner_id: 'u_bob' }, { ...caller, isSystem: true })).toBe(false);
  });

  it('asks in the organization of each record, else in the caller\'s', () => {
    const rows = [{ organization_id: 'org_a' }, { organization_id: 'org_b' }, { organization_id: 'org_a' }, {}];
    expect(organizationsOfOwnedRows(rows, { tenantId: 'org_c' })).toEqual(['org_a', 'org_b', 'org_c']);
    expect(organizationsOfOwnedRows([], { tenantId: 'org_c' })).toEqual(['org_c']);
    expect(organizationsOfOwnedRows([{}], {})).toEqual([undefined]);
  });
});
