// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47830] The company of a record that has none when an update gives it an
 * owner (`first-owner-company.ts`), through the engine's own doors over a
 * stand-in driver, once as one that locks rows and runs transactions and once
 * as one that does neither.
 *
 * Two organizations. In `org_1` a group with two companies: 华东 (`east`) with
 * `zhang` and `wang`, 华南 (`south`) with `chen`; `head` sits at the top of the
 * group and `nobody` nowhere. In `org_2` one company (`north`) with `ning`.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { MOVE_OWNING_COMPANY } from '@objectstack/core';
import { OWNERSHIP_QUEUE_SOURCE_SLOT } from './assignment-rules.js';
import { ObjectQL } from './engine.js';

type Row = Record<string, any>;

const ORG = 'org_1';
const SYSTEM = { isSystem: true, tenantId: ORG, positions: [], permissions: [] };
const NO_ORGANIZATION = { isSystem: true, positions: [], permissions: [] };
const as = (userId: string) => ({ userId, tenantId: ORG, positions: [], permissions: [] });
const lookup = (reference: string, extra: Row = {}) => ({ type: 'lookup', reference, label: reference, ...extra });
const name = { type: 'text', label: 'Name' };

function makeDriver(locks: boolean) {
  const stores = new Map<string, Map<string, Row>>();
  const storeFor = (o: string) => { if (!stores.has(o)) stores.set(o, new Map()); return stores.get(o)!; };
  const reads: Array<{ object: string; ast: any; options: any }> = [];
  const holds = (value: unknown, wanted: any): boolean => {
    if (wanted && typeof wanted === 'object') {
      const [[op, operand], ...more] = Object.entries(wanted);
      if (op !== '$in' || more.length > 0) throw new Error(`driver double: ${JSON.stringify(wanted)} is not implemented`);
      return (operand as unknown[]).includes(value);
    }
    return (value ?? null) === (wanted ?? null);
  };
  const matches = (row: Row, where: any): boolean => Object.entries(where ?? {}).every(([k, v]) => {
    if (k === '$and') return (v as any[]).every((part) => matches(row, part));
    if (k === '$or') return (v as any[]).some((part) => matches(row, part));
    if (k.startsWith('$')) throw new Error(`driver double: ${k} is not implemented`);
    return holds(row[k], v);
  });
  const scoped = (o: string, options: any) => [...storeFor(o).values()]
    .filter((r) => o === 'sys_user' || options?.tenantId == null || r.organization_id === options.tenantId);
  let n = 0;
  let turn: Promise<void> = Promise.resolve();
  /** The writes of rows, in order, and what happens right before the next one. */
  const writes: Array<{ object: string; where: any; data: Row }> = [];
  const meanwhile: { before?: () => void } = {};
  const write = (object: string, where: any, data: Row) => {
    const other = meanwhile.before;
    meanwhile.before = undefined;
    other?.();
    writes.push({ object, where, data });
  };
  const driver: any = {
    name: 'stand-in', version: '0.0.0', supports: locks ? { lockRows: true } : { transactionsUnsupported: true },
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any, options: any) {
      reads.push({ object: o, ast, options });
      const rows = scoped(o, options).filter((r) => matches(r, ast?.where));
      return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((r) => ({ ...r }));
    },
    async findOne(o: string, ast: any, options: any) {
      reads.push({ object: o, ast, options });
      const row = scoped(o, options).find((r) => matches(r, ast?.where));
      return row ? { ...row } : null;
    },
    async create(o: string, data: Row, options: any) {
      const row: Row = { ...data, id: data.id ?? `${o}_${++n}` };
      if (row.organization_id == null && options?.tenantId != null) row.organization_id = options.tenantId;
      storeFor(o).set(row.id, row);
      return { ...row };
    },
    async bulkCreate(o: string, rows: Row[], options: any) { return Promise.all(rows.map((r) => driver.create(o, r, options))); },
    async update(o: string, id: string, data: Row) {
      write(o, { id }, data);
      const row = { ...storeFor(o).get(id), ...data, id };
      storeFor(o).set(id, row);
      return { ...row };
    },
    async bulkUpdate(o: string, rows: Array<{ id: string; data: Row }>, options: any) { return Promise.all(rows.map((r) => driver.update(o, r.id, r.data, options))); },
    async updateMany(o: string, ast: any, data: Row, options: any) {
      write(o, ast?.where, data);
      const rows = scoped(o, options).filter((r) => matches(r, ast?.where));
      for (const r of rows) storeFor(o).set(r.id, { ...r, ...data });
      return rows.length;
    },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any, options: any) { return (await driver.find(o, ast, options)).length; },
    // One transaction at a time, as on SQLite; a rollback puts the rows back as they were.
    async beginTransaction() {
      const earlier = turn;
      let end!: () => void;
      turn = new Promise<void>((resolve) => { end = resolve; });
      await earlier;
      return { rows: new Map([...stores].map(([o, rows]) => [o, new Map(rows)] as const)), end };
    },
    async commit(unit: any) { unit.end(); },
    async rollback(unit: any) { for (const [o, rows] of unit.rows) stores.set(o, rows); unit.end(); },
    async savepoint() {}, async releaseSavepoint() {}, async rollbackToSavepoint() {},
  };
  return { driver, storeFor, reads, writes, meanwhile };
}

const UNITS: Array<[id: string, kind: string, parent: string | null, organization?: string]> = [
  ['group', 'company', null], ['east', 'company', 'group'], ['east_sales', 'department', 'east'],
  ['south', 'company', 'group'], ['north', 'company', null, 'org_2'],
];
const PEOPLE: Array<[id: string, unit: string | null]> = [
  ['zhang', 'east_sales'], ['wang', 'east'], ['chen', 'south'], ['head', 'group'], ['nobody', null], ['ning', 'north'],
];

describe.each([['locks rows', true], ['does not lock rows', false]] as const)('[#47830] the company of a record that gets its first owner, on a driver that %s', (_title, locks) => {
  let engine: ObjectQL;
  let d: ReturnType<typeof makeDriver>;
  let members: string[];

  const define = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'pkg');
  const stored = (id: string, object = 'lead') => d.storeFor(object).get(id)!;
  const ofLead = (id: string) => [stored(id).owner_id ?? null, stored(id).owning_company_id ?? null];
  /** A row as it was before this update: written past the engine. */
  const put = (id: string, row: Row = {}, object = 'lead') => {
    d.storeFor(object).set(id, { id, name: id, organization_id: ORG, owner_id: null, owning_company_id: null, ...row });
    return id;
  };
  const give = (id: string, data: Row, context: any = SYSTEM, options: Row = {}, object = 'lead') =>
    engine.update(object, { id, ...data }, { context, ...options } as any) as Promise<Row>;
  const giveAll = (where: Row, data: Row, context: any = SYSTEM, object = 'lead') =>
    engine.update(object, data, { where, multi: true, context } as any) as Promise<unknown>;
  const refusalOf = async (write: Promise<unknown>) => {
    const error: any = await write.then(() => { throw new Error('the write was not refused'); }, (e) => e);
    return { code: error.code, status: error.status ?? error.statusCode };
  };
  const readsOf = (object: string) => d.reads.filter((read) => read.object === object);
  const forget = () => { d.reads.length = 0; d.writes.length = 0; };

  beforeEach(async () => {
    members = [];
    engine = new ObjectQL();
    d = makeDriver(locks);
    engine.registerDriver(d.driver, true);
    await engine.init();
    const platform = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'platform');
    platform({ name: 'sys_user', fields: { name, primary_business_unit_id: lookup('sys_business_unit') } });
    platform({ name: 'sys_business_unit', fields: {
      name, kind: name, parent_business_unit_id: lookup('sys_business_unit'), organization_id: lookup('sys_organization') } });
    platform({ name: 'sys_member', fields: { user_id: name, role: name } });
    platform({ name: 'sys_assignment_cursor', managedBy: 'engine-owned', fields: {
      rule: name, entry: name, last_user_id: name, version: { type: 'number', label: 'Version' } } });
    for (const [id, kind, parent, organization = ORG] of UNITS) {
      d.storeFor('sys_business_unit').set(id, { id, name: id, kind, parent_business_unit_id: parent, organization_id: organization });
    }
    for (const [id, unit] of PEOPLE) {
      d.storeFor('sys_user').set(id, { id, name: id, primary_business_unit_id: unit });
      d.storeFor('sys_member').set(`m_${id}`, { id: `m_${id}`, user_id: id, organization_id: ORG });
    }
    define({ name: 'lead', fields: { name } });
    define({ name: 'account', fields: { name } });
    define({ name: 'contact', fields: { name, account: lookup('account', { type: 'master_detail' }) } });
    define({ name: 'quote', owningCompany: { inheritFrom: ['opportunity'] }, fields: { name, opportunity: lookup('account') } });
    engine.registerApp({
      id: 'com.acme.crm', name: 'crm', queues: [{ name: 'intake', label: 'Intake', members: [] }],
      assignmentRules: [{ name: 'lead_intake', label: 'Intake', object: 'lead', active: true,
        entries: [{ name: 'all', assignTo: { type: 'queue', value: 'intake' }, strategy: 'round_robin' }] }],
    } as any);
    (engine as any)[OWNERSHIP_QUEUE_SOURCE_SLOT] = () => ({
      resolveQueue: async (queue: string) => ({ name: queue, label: queue, source: 'declared', organizationId: null, members: [] }),
      expandMembers: async () => [...members],
    });
  });

  describe('a web lead', () => {
    const webLead = async () => stored((await engine.insert('lead', { name: 'web', organization_id: ORG }, { context: SYSTEM } as any) as Row).id);

    it('a rule that picks a person at creation gives it that person\'s company', async () => {
      members = ['chen'];
      expect(await webLead()).toMatchObject({ owner_id: 'chen', owning_company_id: 'south' });
    });

    it('a rule that finds nobody parks it with no company, and who takes it brings theirs', async () => {
      const lead = await webLead();
      expect(lead).toMatchObject({ queue: 'intake' });
      expect(ofLead(lead.id)).toEqual([null, null]);
      await give(lead.id, { owner_id: 'zhang' });
      expect(ofLead(lead.id)).toEqual(['zhang', 'east']);
    });
  });

  describe('by id', () => {
    it('is the new owner\'s company, not the writer\'s, in the statement that writes the owner', async () => {
      const answer = await give(put('l1'), { owner_id: 'chen' }, as('zhang'));
      expect(answer).toMatchObject({ owner_id: 'chen', owning_company_id: 'south' });
      expect(d.writes).toHaveLength(1);
      expect(d.writes[0]!.data).toMatchObject({ owner_id: 'chen', owning_company_id: 'south' });
    });

    it('an owner that gives no answer leaves it empty, never the writer\'s company, and the next owner fills it', async () => {
      put('l1');
      for (const owner of ['head', 'nobody']) {
        await give('l1', { owner_id: owner }, as('zhang'));
        expect(ofLead('l1')).toEqual([owner, null]);
      }
      await give('l1', { owner_id: 'chen' }, as('zhang'));
      expect(ofLead('l1')).toEqual(['chen', 'south']);
    });

    it('a record with a company keeps it, given on, released and taken by somebody of another one', async () => {
      await give(put('l1'), { owner_id: 'zhang' });
      for (const owner of ['chen', null, 'chen']) {
        await give('l1', { owner_id: owner });
        expect(ofLead('l1')).toEqual([owner, 'east']);
      }
      // One that is no company any more is left as well.
      await give(put('l2', { owning_company_id: 'closed' }), { owner_id: 'zhang' });
      expect(ofLead('l2')).toEqual(['zhang', 'closed']);
    });

    it('nothing else an update writes fills it: another field, the same owner again, no owner', async () => {
      put('l1', { owner_id: 'zhang' });
      await give('l1', { name: 'renamed' });
      await give('l1', { owner_id: 'zhang', name: 'again' });
      expect(ofLead('l1')).toEqual(['zhang', null]);
      await give('l1', { owner_id: null });
      expect(ofLead('l1')).toEqual([null, null]);
    });

    it('a company the write names is the one it gets, and a system write that says none gets none', async () => {
      await give(put('l1'), { owner_id: 'zhang', owning_company_id: 'south' });
      expect(ofLead('l1')).toEqual(['zhang', 'south']);
      await give(put('l2'), { owner_id: 'zhang', owning_company_id: null });
      expect(ofLead('l2')).toEqual(['zhang', null]);
      await give(put('l3'), { owner_id: 'zhang', owning_company_id: 'south' }, as('zhang'), { [MOVE_OWNING_COMPANY]: true });
      expect(ofLead('l3')).toEqual(['zhang', 'south']);
      expect(await refusalOf(give(put('l4'), { owner_id: 'zhang', owning_company_id: 'group' }))).toMatchObject({ code: 'VALIDATION_FAILED' });
      expect(ofLead('l4')).toEqual([null, null]);
    });

    it('a company a person sends with an ordinary edit is taken out and changes nothing; asked to be strict, the write is refused', async () => {
      await give(put('l1'), { owner_id: 'zhang', owning_company_id: 'south' }, as('zhang'));
      expect(ofLead('l1')).toEqual(['zhang', 'east']);
      const strict = give(put('l2'), { owner_id: 'zhang', owning_company_id: 'south' }, as('zhang'), { strictReadonlyWrites: true });
      expect(await refusalOf(strict)).toMatchObject({ code: 'ERR_READONLY_FIELD_REJECTED' });
      expect(ofLead('l2')).toEqual([null, null]);
    });

    it('a source document and a master answer before the owner, also one that is set in the same write', async () => {
      put('a_south', { owning_company_id: 'south' }, 'account');
      put('a_none', {}, 'account');
      await give(put('q1', { opportunity: 'a_south' }, 'quote'), { owner_id: 'zhang' }, SYSTEM, {}, 'quote');
      expect(stored('q1', 'quote').owning_company_id).toBe('south');
      await give(put('q2', { opportunity: 'a_none' }, 'quote'), { owner_id: 'zhang', opportunity: 'a_south' }, SYSTEM, {}, 'quote');
      expect(stored('q2', 'quote').owning_company_id).toBe('south');
      await give(put('q3', { opportunity: 'a_none' }, 'quote'), { owner_id: 'zhang' }, SYSTEM, {}, 'quote');
      expect(stored('q3', 'quote').owning_company_id).toBe('east');
      await give(put('c1', { account: 'a_south' }, 'contact'), { owner_id: 'zhang' }, SYSTEM, {}, 'contact');
      expect(stored('c1', 'contact').owning_company_id).toBe('south');
    });

    it('an owner that a hook sets counts, and the after hook is handed the company', async () => {
      let heard: Row = {};
      engine.registerHook('beforeUpdate', (ctx: any) => { ctx.input.data.owner_id = 'chen'; }, { object: 'lead' });
      engine.registerHook('afterUpdate', (ctx: any) => { heard = { before: ctx.previous.owning_company_id, after: ctx.result.owning_company_id }; }, { object: 'lead' });
      await give(put('l1'), { name: 'x' });
      expect(ofLead('l1')).toEqual(['chen', 'south']);
      expect(heard).toEqual({ before: null, after: 'south' });
    });

    it('the only company of an organization is written too; where there is none, or no units at all, nothing is', async () => {
      await give(put('l1', { organization_id: 'org_2' }), { owner_id: 'ning' }, NO_ORGANIZATION);
      expect(ofLead('l1')).toEqual(['ning', 'north']);
      for (const [id] of UNITS) d.storeFor('sys_business_unit').delete(id);
      await give(put('l2'), { owner_id: 'zhang' });
      expect(ofLead('l2')).toEqual(['zhang', null]);
    });

    it('of two who take it at once one gets it, with their own company; the other is refused', async () => {
      engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
        if (opCtx.operation === 'update' && opCtx.context?.userId) opCtx.writePrecondition = { owner_id: null };
        await next();
      });
      put('l1');
      const taken = await Promise.allSettled([give('l1', { owner_id: 'zhang' }, as('zhang')), give('l1', { owner_id: 'chen' }, as('chen'))]);
      expect(taken.filter((t) => t.status === 'rejected').map((t: any) => t.reason.code)).toEqual(['CONCURRENT_UPDATE']);
      expect([['zhang', 'east'], ['chen', 'south']]).toContainEqual(ofLead('l1'));
    });

    it('a company that somebody else gives it during the write is never replaced', async () => {
      put('l1');
      engine.registerHook('beforeUpdate', () => { put('l1', { owner_id: 'chen', owning_company_id: 'south' }); }, { object: 'lead' });
      await give('l1', { owner_id: 'zhang' });
      expect(ofLead('l1')).toEqual(['zhang', 'south']);
    });

    if (!locks) {
      it('nor one that is given between the last read and the statement: the write is refused', async () => {
        put('l1');
        d.meanwhile.before = () => { put('l1', { owner_id: 'chen', owning_company_id: 'south' }); };
        expect(await refusalOf(give('l1', { owner_id: 'zhang' }))).toEqual({ code: 'CONCURRENT_UPDATE', status: 409 });
        expect(ofLead('l1')).toEqual(['chen', 'south']);
      });
    }
  });

  describe('by a condition', () => {
    it('each row gets its own answer and a row with a company keeps it; the after hooks are handed each row\'s', async () => {
      const heard: Row = {};
      engine.registerHook('afterUpdate', (ctx: any) => { heard[ctx.input.id] = [ctx.input.data.owning_company_id, ctx.result.owning_company_id]; }, { object: 'quote' });
      put('a_south', { owning_company_id: 'south' }, 'account');
      put('q1', {}, 'quote');
      put('q2', { opportunity: 'a_south' }, 'quote');
      put('q3', { owner_id: 'chen', owning_company_id: 'north_old' }, 'quote');
      put('q4', { name: 'other' }, 'quote');
      const count = await giveAll({ id: { $in: ['q1', 'q2', 'q3'] } }, { owner_id: 'zhang', name: 'given' }, SYSTEM, 'quote');
      expect(count).toBe(3);
      expect(['q1', 'q2', 'q3', 'q4'].map((id) => [stored(id, 'quote').owner_id, stored(id, 'quote').owning_company_id])).toEqual([
        ['zhang', 'east'], ['zhang', 'south'], ['zhang', 'north_old'], [null, null],
      ]);
      expect(heard).toEqual({ q1: ['east', 'east'], q2: ['south', 'south'], q3: [undefined, 'north_old'] });
    });

    it('is the same where nothing listens, and two organizations are answered by their own units', async () => {
      put('l1');
      put('l2', { organization_id: 'org_2' });
      expect(await giveAll({ owner_id: null }, { owner_id: 'zhang' }, NO_ORGANIZATION)).toBe(2);
      // `zhang` sits in a unit of `org_1`, so the other organization has no company for them.
      expect(ofLead('l1')).toEqual(['zhang', 'east']);
      expect(ofLead('l2')).toEqual(['zhang', null]);
      put('l3');
      put('l4', { organization_id: 'org_2' });
      expect(await giveAll({ owner_id: null }, { owner_id: 'ning' }, NO_ORGANIZATION)).toBe(2);
      expect([ofLead('l3'), ofLead('l4')]).toEqual([['ning', null], ['ning', 'north']]);
    });

    it('a list longer than one statement binds is written whole', async () => {
      const ids = Array.from({ length: 1203 }, (_, i) => put(`many_${i}`, i % 2 ? { owning_company_id: 'south' } : {}));
      expect(await giveAll({ owner_id: null }, { owner_id: 'zhang' })).toBe(1203);
      expect(new Set(ids.map((id, i) => `${i % 2}:${ofLead(id)}`))).toEqual(new Set(['0:zhang,east', '1:zhang,south']));
    });

    it('the row check judges each row with the company it gets', async () => {
      const judged: unknown[] = [];
      engine.registerMiddleware(async (opCtx: any, next: () => Promise<void>) => {
        if (opCtx.operation === 'update') opCtx.postHookWriteImageCheck = { evaluate: async (rows: Row[]) => { judged.push(...rows.map((r) => r.owning_company_id ?? null)); } };
        await next();
      });
      put('l1');
      put('l2', { owning_company_id: 'south' });
      await giveAll({ owner_id: null }, { owner_id: 'zhang' });
      await give(put('l3'), { owner_id: 'zhang' });
      expect(judged).toEqual(['east', 'south', 'east']);
    });

    it('a list of entries with their own values gives each record its own', async () => {
      put('l1');
      put('l2');
      await engine.updateEach('lead', [
        { where: { id: 'l1' }, data: { owner_id: 'zhang' } }, { where: { id: 'l2' }, data: { owner_id: 'chen' } },
      ], { context: SYSTEM } as any);
      expect([ofLead('l1'), ofLead('l2')]).toEqual([['zhang', 'east'], ['chen', 'south']]);
    });

    if (locks) {
      it('all rows are written or none: a statement that fails takes the earlier ones back', async () => {
        put('l1');
        put('l2', { owning_company_id: 'south' });
        const { updateMany } = d.driver;
        let statements = 0;
        d.driver.updateMany = async (...args: unknown[]) => { if (++statements === 2) throw new Error('disk full'); return updateMany(...args); };
        await expect(giveAll({ owner_id: null }, { owner_id: 'zhang' })).rejects.toThrow();
        expect(statements).toBe(2);
        expect([ofLead('l1'), ofLead('l2')]).toEqual([[null, null], [null, 'south']]);
      });
    } else {
      it('a row that gets a company meanwhile is left out of the count; one that comes to match later is not written', async () => {
        put('l1');
        put('l2');
        d.meanwhile.before = () => { put('l1', { owning_company_id: 'south' }); put('l3'); };
        expect(await giveAll({ owner_id: null }, { owner_id: 'zhang' })).toBe(1);
        expect([ofLead('l1'), ofLead('l2'), ofLead('l3')]).toEqual([[null, 'south'], ['zhang', 'east'], [null, null]]);
      });
    }
  });

  describe('what it costs', () => {
    const units = () => readsOf('sys_business_unit').length;

    it.each(['by id', 'by a condition'])('%s: nothing for a write that gives no owner, or a record that has a company', async (way) => {
      const write = (id: string, data: Row) => (way === 'by id' ? give(id, data) : giveAll({ id: { $in: [id] } }, data));
      put('l1');
      put('l2', { owning_company_id: 'south' });
      forget();
      await write('l1', { name: 'x' });
      expect([units(), readsOf('sys_user').length]).toEqual([0, 0]);
      if (way === 'by id') {
        await write('l2', { owner_id: 'zhang' });
        expect([units(), readsOf('sys_user').length]).toEqual([0, 0]);
      }
    });

    it.each(['by id', 'by a condition'])('%s: one read where the organization has no company, and no second read of the rows', async (way) => {
      const write = (id: string, data: Row) => (way === 'by id' ? give(id, data) : giveAll({ id: { $in: [id] } }, data));
      for (const [id] of UNITS) d.storeFor('sys_business_unit').delete(id);
      put('l1');
      forget();
      await write('l1', { owner_id: 'zhang' });
      expect([units(), readsOf('sys_user').length]).toEqual([1, 0]);
      expect(readsOf('lead').filter((read) => read.options?.lockRows)).toEqual([]);
      const plain = readsOf('lead').length;
      forget();
      await write('l1', { name: 'x' });
      expect(plain).toBe(readsOf('lead').length);
    });

    it('a take asks for the companies once', async () => {
      put('l1');
      forget();
      await give('l1', { owner_id: 'zhang' });
      expect(readsOf('sys_business_unit').filter((read) => JSON.stringify(read.ast.where).includes('"kind"'))).toHaveLength(1);
      expect(readsOf('sys_user')).toHaveLength(1);
    });
  });

  // A roll-up is recomputed where the write names a field it reads, and the
  // company is no field of what the caller sent.
  describe('a roll-up that reads the company', () => {
    const inEast = { object: 'item', field: 'id', function: 'count', filter: { owning_company_id: 'east' } };
    const item = (id: string, row: Row = {}) => put(id, { basket: 'b1', ...row }, 'item');
    const ways: Array<[string, (ids: string[], data: Row, context?: any) => Promise<unknown>]> = [
      ['by id', async (ids, data, context) => { for (const id of ids) await give(id, data, context, {}, 'item'); }],
      ['by a condition', (ids, data, context) => giveAll({ id: { $in: ids } }, data, context, 'item')],
      ['by a condition, with an after hook', (ids, data, context) => {
        engine.registerHook('afterUpdate', () => {}, { object: 'item' } as any);
        return giveAll({ id: { $in: ids } }, data, context, 'item');
      }],
    ];
    const withItems = (validations: Row[] = []) => {
      define({ name: 'basket', fields: { name, east_items: { type: 'summary', label: 'East', summaryOperations: inEast } } });
      define({ name: 'item', fields: { name, basket: lookup('basket', { type: 'master_detail' }) }, validations });
      put('b1', { east_items: 0 }, 'basket');
    };

    it.each(ways)('by its filter: it counts the rows that got their company %s', async (_way, write) => {
      withItems();
      item('i3', { owner_id: 'chen', owning_company_id: 'south' });
      await write([item('i1'), item('i2'), 'i3'], { owner_id: 'zhang' });
      expect(['i1', 'i2', 'i3'].map((id) => stored(id, 'item').owning_company_id)).toEqual(['east', 'east', 'south']);
      expect(stored('b1', 'basket').east_items).toBe(2);
    });

    it.each(ways)('because it hangs on the company: the company\'s own figure is recomputed %s', async (_way, write) => {
      engine.registry.registerObject({ name: 'sys_business_unit', label: 'Unit', fields: {
        name, kind: name, parent_business_unit_id: lookup('sys_business_unit'), organization_id: lookup('sys_organization'),
        items: { type: 'summary', label: 'Items', summaryOperations: { object: 'item', field: 'id', function: 'count', relationshipField: 'owning_company_id' } },
      } } as any, 'platform');
      withItems();
      await write([item('i1'), item('i2')], { owner_id: 'zhang' });
      expect(stored('east', 'sys_business_unit').items).toBe(2);
    });

    it.each(ways)('a rule that reads it judges the figure with the rows already judged, %s', async (_way, write) => {
      withItems([{
        name: 'one_of_east', type: 'script', severity: 'error', message: 'East has one here',
        condition: 'record.basket.east_items != null && record.basket.east_items >= 1',
      }]);
      expect(await refusalOf(write([item('i1'), item('i2')], { owner_id: 'zhang' }))).toMatchObject({ code: 'VALIDATION_FAILED' });
    });
  });

  if (locks) {
    it('in an open transaction the parent of a total by company is held before the row, as for any total that moves', async () => {
      define({ name: 'basket', fields: { name, east_items: { type: 'summary', label: 'East', summaryOperations: {
        object: 'item', field: 'id', function: 'count', filter: { owning_company_id: 'east' } } } } });
      define({ name: 'item', fields: { name, basket: lookup('basket', { type: 'master_detail' }) } });
      put('b1', { east_items: 0 }, 'basket');
      put('i1', { basket: 'b1' }, 'item');
      const order: string[] = [];
      d.driver.rowHoldFor = (object: string, hold: string) => async (query: any, options: any) => {
        order.push(`${hold} ${object}`);
        return d.driver.find(object, query, options);
      };
      const { findOne, find } = d.driver;
      for (const [method, real] of [['find', find], ['findOne', findOne]] as const) {
        d.driver[method] = (object: string, ast: any, options: any) => {
          if (options?.lockRows) order.push(`row ${object}`);
          return real(object, ast, options);
        };
      }
      await engine.transaction(async () => give('i1', { owner_id: 'zhang' }, as('zhang'), {}, 'item'));
      expect(order.indexOf('change basket')).toBeGreaterThanOrEqual(0);
      expect(order.indexOf('change basket')).toBeLessThan(order.indexOf('row item'));
      expect(order.slice(order.indexOf('row item')).filter((step) => step.startsWith('change'))).toEqual([]);
    });

    it('a hook that asks for a transaction around an update of the company gets one for a take', async () => {
      const ran: unknown[] = [];
      engine.registerHook('afterUpdate', (ctx: any) => { ran.push(ctx.result.owning_company_id); }, {
        object: 'lead', requireTransaction: 'savepoint', transactionFields: ['owning_company_id'],
      } as any);
      await give(put('l1'), { owner_id: 'zhang' });
      await giveAll({ id: { $in: [put('l2'), put('l3', { owning_company_id: 'south' })] } }, { owner_id: 'zhang' });
      expect(ran).toEqual(['east', 'east', 'south']);
    });
  }
});
