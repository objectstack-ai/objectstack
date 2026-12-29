// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0117] The company a new record is marked with, through the engine's own
 * doors over a stand-in driver that scopes a read to the organization its
 * options name, as the SQL driver does.
 *
 * The organization: a group whose top unit is typed as a company, with 华东
 * (`east`) and 华南 (`south`) below it and a finance department directly under
 * the top. `zhang` sits in 华东, `chen` in 华南, `head` in finance.
 */

import { AsyncResource } from 'node:async_hooks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appAuthoredSystemContext, withRequestGrantRows, withTriggeringRecord } from '@objectstack/core';
import { ObjectQL } from './engine.js';
import { bindHooksToEngine } from './hook-binder.js';
import { runInSavepoint } from './open-transaction.js';
import { carriesOwningCompany } from './owning-company-stamp.js';

type Row = Record<string, any>;

const ORG = 'org_1';
const as = (userId: string) => ({ userId, tenantId: ORG, positions: [], permissions: [] });
const SYSTEM = { isSystem: true, tenantId: ORG, positions: [], permissions: [] };
const lookup = (reference: string, extra: Row = {}) => ({ type: 'lookup', reference, label: reference, ...extra });
const name = { type: 'text', label: 'Name' };

function makeDriver() {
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
    if (k.startsWith('$')) throw new Error(`driver double: ${k} is not implemented`);
    return holds(row[k], v);
  });
  const scoped = (o: string, options: any) => [...storeFor(o).values()]
    .filter((r) => o === 'sys_user' || options?.tenantId == null || r.organization_id === options.tenantId);
  let n = 0;
  const driver: any = {
    name: 'memory', version: '0.0.0', supports: {},
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(o: string, ast: any, options: any) {
      reads.push({ object: o, ast, options });
      const rows = scoped(o, options).filter((r) => matches(r, ast?.where));
      return (typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows).map((r) => ({ ...r }));
    },
    async findOne(o: string, ast: any, options: any) {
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
      const row = { ...storeFor(o).get(id), ...data, id };
      storeFor(o).set(id, row);
      return { ...row };
    },
    async updateMany(o: string, ast: any, data: Row, options: any) {
      const rows = scoped(o, options).filter((r) => matches(r, ast?.where));
      for (const r of rows) storeFor(o).set(r.id, { ...r, ...data });
      return rows.length;
    },
    async delete(o: string, id: string) { return storeFor(o).delete(id); },
    async count(o: string, ast: any, options: any) { return (await driver.find(o, ast, options)).length; },
    async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; }, async commit() {}, async rollback() {},
  };
  return { driver, storeFor, reads };
}

const UNITS: Array<[id: string, kind: string, parent: string | null, organization?: string]> = [
  ['group', 'company', null],
  ['finance', 'department', 'group'],
  ['east', 'company', 'group'],
  ['east_sales', 'department', 'east'],
  ['south', 'company', 'group'],
  ['south_sales', 'department', 'south'],
  ['foreign', 'company', null, 'org_2'],
];
const PEOPLE: Array<[id: string, unit: string | null]> = [
  ['zhang', 'east_sales'], ['chen', 'south_sales'], ['head', 'finance'], ['nobody', null],
];

describe('[ADR-0117] the company of a new record', () => {
  let engine: ObjectQL;
  let d: ReturnType<typeof makeDriver>;

  const define = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'pkg');
  const create = (object: string, row: Row, context: any) => engine.insert(object, row as any, { context } as any) as Promise<Row>;
  const markOf = (object: string, id: string) => d.storeFor(object).get(id)?.owning_company_id ?? null;
  /** Create, and answer the mark the stored row carries. */
  const marked = async (object: string, row: Row, context: any) => markOf(object, (await create(object, row, context)).id);
  /** {@link marked}, where the engine asked before the create ([#44091], what an import matches by) names the same company. */
  const markedAsAsked = async (object: string, row: Row, context: any) => {
    const asked = await engine.owningCompaniesOfNewRows(object, [row], context);
    const mark = await marked(object, row, context);
    expect(asked, 'asked before the create').toEqual([mark]);
    return mark;
  };
  const refusalOf = async (write: Promise<unknown>) => {
    const error: any = await write.then(() => { throw new Error('the write was not refused'); }, (e) => e);
    return { code: error.code, fields: (error.fields ?? error.details?.fields ?? []).map((f: any) => [f.field, f.code]), message: String(error.message) };
  };

  const boot = async () => {
    engine = new ObjectQL();
    d = makeDriver();
    engine.registerDriver(d.driver, true);
    await engine.init();
    const platform = (body: Row) => engine.registry.registerObject({ label: body.name, ...body } as any, 'platform');
    platform({ name: 'sys_user', fields: { name, primary_business_unit_id: lookup('sys_business_unit') } });
    platform({ name: 'sys_business_unit', fields: {
      name, kind: name, parent_business_unit_id: lookup('sys_business_unit'), organization_id: lookup('sys_organization') } });
    for (const [id, kind, parent, organization = ORG] of UNITS) {
      d.storeFor('sys_business_unit').set(id, { id, name: id, kind, parent_business_unit_id: parent, organization_id: organization });
    }
    for (const [id, unit] of PEOPLE) d.storeFor('sys_user').set(id, { id, name: id, primary_business_unit_id: unit });

    define({ name: 'account', fields: { name } });
    define({ name: 'opportunity', fields: { name, account: lookup('account') } });
    define({ name: 'contact', fields: { name, account: { ...lookup('account'), type: 'master_detail' } } });
    define({ name: 'quote', owningCompany: { inheritFrom: ['opportunity', 'order'] }, fields: {
      name, account: { ...lookup('account'), type: 'master_detail' }, opportunity: lookup('opportunity'), order: lookup('order') } });
    define({ name: 'quote_line', fields: { name, quote: { ...lookup('quote'), type: 'master_detail' } } });
    define({ name: 'order', fields: { name } });
  };
  beforeEach(boot);

  it('is the company above the owner, for a person\'s create and an API caller\'s', async () => {
    expect(await markedAsAsked('opportunity', { name: 'A', owner_id: 'zhang' }, as('zhang'))).toBe('east');
    // The owner's, not the acting person's; the acting person's where the record has no owner.
    expect(await markedAsAsked('opportunity', { name: 'B', owner_id: 'chen' }, as('zhang'))).toBe('south');
    expect(await markedAsAsked('opportunity', { name: 'C' }, as('chen'))).toBe('south');
  });

  it('is empty where no company stands above the person, the top unit of a group included', async () => {
    expect(await markedAsAsked('opportunity', { name: 'A', owner_id: 'head' }, as('head'))).toBeNull();
    expect(await markedAsAsked('opportunity', { name: 'B', owner_id: 'nobody' }, as('nobody'))).toBeNull();
  });

  it('is the top unit where that is the only company', async () => {
    for (const id of ['east', 'south']) d.storeFor('sys_business_unit').get(id)!.kind = 'division';
    expect(await markedAsAsked('opportunity', { name: 'A', owner_id: 'zhang' }, as('zhang'))).toBe('group');
  });

  it('is read from the owner a beforeInsert hook wrote', async () => {
    engine.registerHook('beforeInsert', (ctx: any) => { ctx.input.data.owner_id = 'chen'; }, { object: 'opportunity' });
    expect(await marked('opportunity', { name: 'A' }, as('zhang'))).toBe('south');
  });

  it('a detail takes its master\'s; an object that declares its sources never does', async () => {
    const group = await create('account', { name: '甲集团', owner_id: 'zhang' }, as('zhang'));
    expect(markOf('account', group.id)).toBe('east');
    expect(await markedAsAsked('contact', { name: 'c', account: group.id }, as('chen'))).toBe('east');
    expect(await markedAsAsked('quote', { name: 'q1', account: group.id, owner_id: 'zhang' }, as('zhang'))).toBe('east');
    const south = await create('quote', { name: 'q2', account: group.id, owner_id: 'chen' }, as('chen'));
    expect(markOf('quote', south.id)).toBe('south');
    expect(await markedAsAsked('quote_line', { name: 'l', quote: south.id }, as('zhang'))).toBe('south');
  });

  it('asks the declared sources in order, and passes over one that is empty or has no mark', async () => {
    const account = await create('account', { name: 'a', owner_id: 'zhang' }, as('zhang'));
    const unmarked = await create('opportunity', { name: 'o', owner_id: 'head' }, as('head'));
    const order = await create('order', { name: 'so', owner_id: 'chen' }, as('chen'));
    const east = await create('opportunity', { name: 'o2', owner_id: 'zhang' }, as('zhang'));
    const quote = (row: Row) => marked('quote', { name: 'q', account: account.id, owner_id: 'head', ...row }, as('head'));

    expect(await quote({ opportunity: east.id, order: order.id })).toBe('east');
    expect(await quote({ order: order.id })).toBe('south');
    expect(await quote({ opportunity: unmarked.id, order: order.id })).toBe('south');
    expect(await quote({})).toBeNull();
  });

  describe('[#47057] a source whose object is not registered', () => {
    it('is passed over: the next source decides, else the owner, else nothing', async () => {
      define({ name: 'parcel', owningCompany: { inheritFrom: ['visit', 'order'] }, fields: { name, visit: lookup('of_a_plugin'), order: lookup('order') } });
      const order = await create('order', { name: 'so', owner_id: 'chen' }, as('chen'));
      const unmarked = await create('order', { name: 'so2', owner_id: 'head' }, as('head'));
      for (const context of [as('zhang'), { ...SYSTEM, userId: 'zhang' }]) {
        const parcel = (row: Row) => markedAsAsked('parcel', { name: 'p', visit: 'v1', ...row }, context);
        expect(await parcel({ order: order.id, owner_id: 'zhang' })).toBe('south');
        expect(await parcel({ order: unmarked.id, owner_id: 'zhang' })).toBe('east');
        expect(await parcel({ owner_id: 'chen' })).toBe('south');
        expect(await parcel({ owner_id: 'head' })).toBeNull();
      }
      expect(await markedAsAsked('parcel', { name: 'p', visit: 'v1' }, SYSTEM)).toBeNull();
    });

    it('is passed over as a master too', async () => {
      define({ name: 'stop', fields: { name, visit: { ...lookup('of_a_plugin'), type: 'master_detail' } } });
      expect(await markedAsAsked('stop', { name: 's', visit: 'v1', owner_id: 'chen' }, SYSTEM)).toBe('south');
    });
  });

  it('a body registered unparsed: a listed field that is no single-value lookup is no source', async () => {
    const account = (await create('account', { name: 'A', owner_id: 'chen' }, as('chen'))).id;
    const { reference } = lookup('account');
    for (const [object, field, value] of [
      ['by_text', { type: 'text', reference, label: 'A' }, account],
      ['by_many', { type: 'lookup', reference, label: 'A', multiple: true }, [account]],
      ['by_master', { type: 'master_detail', reference, label: 'A' }, account],
    ] as const) {
      define({ name: object, owningCompany: { inheritFrom: ['from', 'constructor'] }, fields: { name, from: field } });
      expect([object, await markedAsAsked(object, { name: 'x', from: value }, as('zhang'))]).toEqual([object, 'east']);
    }
  });

  it('a source whose mark is no company any more answers nothing', async () => {
    const account = await create('account', { name: 'a', owner_id: 'zhang' }, as('zhang'));
    const order = await create('order', { name: 'so', owner_id: 'chen' }, as('chen'));
    d.storeFor('sys_business_unit').get('south')!.kind = 'division';
    expect(await markedAsAsked('quote', { name: 'q', account: account.id, order: order.id, owner_id: 'zhang' }, as('zhang'))).toBe('east');
  });

  it('a batch marks each row by its own answer, with one read per object', async () => {
    d.reads.length = 0;
    const rows = await engine.insert('opportunity', [
      { name: 'a', owner_id: 'zhang' }, { name: 'b', owner_id: 'chen' }, { name: 'c', owner_id: 'head' }, { name: 'd', owner_id: 'zhang' },
    ] as any, { context: as('zhang') } as any) as Row[];
    expect(rows.map((r) => markOf('opportunity', r.id))).toEqual(['east', 'south', null, 'east']);
    const stamped = d.reads.filter((r) => r.object === 'sys_user' && r.ast?.fields?.includes('primary_business_unit_id'));
    expect(stamped).toHaveLength(1);
  });

  describe('one transaction', () => {
    const asked = () => d.reads.filter((r) => r.ast?.fields?.includes('primary_business_unit_id')
      || r.ast?.fields?.includes('owning_company_id') || r.ast?.fields?.includes('parent_business_unit_id')).map((r) => r.object);
    const inOne = <T,>(body: (context: any) => Promise<T>) =>
      engine.transaction(async (trx: any) => body({ ...as('zhang'), ...trx }), as('zhang') as any) as Promise<T>;
    const moveOwnerTo = (unit: string, context: any) =>
      engine.update('sys_user', { id: 'zhang', primary_business_unit_id: unit } as any, { context: { ...context, isSystem: true } } as any);

    it.each([
      ['an object', () => ({})],
      ['a function, as the SQL driver\'s is', () => () => {}],
    ])('reads what its inserts share once: a document and ten lines cost one read more than the document (the handle is %s)', async (_, handle) => {
      d.driver.beginTransaction = async () => handle();
      const lines = await inOne(async (context) => {
        d.reads.length = 0;
        const quote = await create('quote', { name: 'q' }, context);
        const alone = asked();
        const ids: string[] = [];
        for (let i = 0; i < 10; i++) ids.push((await create('quote_line', { name: `l${i}`, quote: quote.id }, context)).id);
        expect(asked()).toEqual([...alone, 'quote']);
        return ids;
      });
      expect(lines.map((id) => markOf('quote_line', id))).toEqual(Array(10).fill('east'));
    });

    it('in an organization with no company costs one read for all of them', async () => {
      for (const unit of d.storeFor('sys_business_unit').values()) if (unit.organization_id === ORG) unit.kind = 'department';
      await inOne(async (context) => {
        d.reads.length = 0;
        const quote = await create('quote', { name: 'q' }, context);
        for (let i = 0; i < 10; i++) expect(await markedAsAsked('quote_line', { name: `l${i}`, quote: quote.id }, context)).toBe(null);
        expect(asked()).toEqual(['sys_business_unit']);
      });
    });

    it('keeps the answers of two organizations apart', async () => {
      await inOne(async (context) => {
        expect(await markedAsAsked('order', { name: 'o' }, context)).toBe('east');
        const other = await create('order', { name: 'o' }, { ...context, tenantId: 'org_2' });
        expect(markOf('order', other.id)).toBe(null);
        expect(await markedAsAsked('order', { name: 'o' }, context)).toBe('east');
      });
    });

    it('drops what a write by condition changed, a delete and the references it clears', async () => {
      await inOne(async (context) => {
        const system = { ...context, isSystem: true };
        const mark = () => marked('order', { name: 'o' }, context);
        expect(await mark()).toBe('east');
        await engine.update('sys_user', { primary_business_unit_id: 'south_sales' } as any, { where: { name: 'zhang' }, multi: true, context: system } as any);
        expect(await mark()).toBe('south');
        await engine.delete('sys_business_unit', { where: { id: 'south_sales' }, context: system } as any);
        expect(d.storeFor('sys_user').get('zhang')!.primary_business_unit_id ?? null).toBe(null);
        expect(await mark()).toBe(null);
      });
    });

    it('keeps nothing read in a savepoint, whose rollback takes the rows back', async () => {
      await engine.transaction(async (trx: any) => {
        const context = { ...as('zhang'), ...trx };
        const handle = context.transaction;
        handle.transaction = async (body: (nested: object) => Promise<unknown>) => body({});
        await expect(runInSavepoint(engine, async () => {
          d.storeFor('sys_user').get('zhang')!.primary_business_unit_id = 'south_sales';
          expect(await markedAsAsked('order', { name: 'o' }, context)).toBe('south');
          throw new Error('back');
        })).rejects.toThrow('back');
        d.storeFor('sys_user').get('zhang')!.primary_business_unit_id = 'east_sales';
        expect(await markedAsAsked('order', { name: 'o' }, context)).toBe('east');
      }, as('zhang') as any);
    });

    it('two at the same time wait for one read, and each gets the answer', async () => {
      await inOne(async (context) => {
        d.reads.length = 0;
        const rows = await Promise.all(['a', 'b', 'c'].map((n) => create('order', { name: n }, context)));
        expect(rows.map((r) => markOf('order', r.id))).toEqual(['east', 'east', 'east']);
        expect(asked().filter((o) => o === 'sys_user')).toHaveLength(1);
      });
    });

    it('asks again once it has written a person, a unit or a source, or run a raw command', async () => {
      await inOne(async (context) => {
        const mark = async () => markOf('order', (await create('order', { name: 'o' }, context)).id);
        expect(await mark()).toBe('east');
        await moveOwnerTo('south_sales', context);
        expect(await mark()).toBe('south');

        await engine.update('sys_business_unit', { id: 'south_sales', parent_business_unit_id: 'east' } as any, { context: { ...context, isSystem: true } } as any);
        expect(await mark()).toBe('east');

        const quote = await create('quote', { name: 'q' }, context);
        const line = async () => markOf('quote_line', (await create('quote_line', { name: 'l', quote: quote.id }, context)).id);
        expect(await line()).toBe('east');
        await engine.update('quote', { id: quote.id, owning_company_id: 'south' } as any, { context: { ...context, isSystem: true } } as any);
        expect(await line()).toBe('south');

        d.storeFor('sys_user').get('zhang')!.primary_business_unit_id = 'finance';
        expect(await mark()).toBe('east');
        await engine.execute('UPDATE sys_user SET …');
        expect(await mark()).toBe(null);
      });
    });

    it('a write under a name the registry does not know gets no count of its own: it drops all', async () => {
      await inOne(async (context) => {
        const mark = () => marked('order', { name: 'o' }, context);
        const through = (object: string) => (engine as any).executeWithMiddleware({ object, operation: 'update', context }, async () => null);
        expect(await mark()).toBe('east');
        d.storeFor('sys_user').get('zhang')!.primary_business_unit_id = 'south_sales';
        await through('order');
        expect(await mark()).toBe('east');
        await through('no_such_object');
        expect(await mark()).toBe('south');
      });
    });

    it('two transactions that a driver gives one handle share nothing', async () => {
      const handle = {};
      d.driver.beginTransaction = async () => handle;
      expect(await inOne((context) => marked('order', { name: 'o' }, context))).toBe('east');
      d.storeFor('sys_user').get('zhang')!.primary_business_unit_id = 'south_sales';
      expect(await inOne((context) => marked('order', { name: 'o' }, context))).toBe('south');
    });

    it('two transactions begun and committed by hand on one handle share nothing', async () => {
      const handle = () => {};
      d.driver.beginTransaction = async () => handle;
      const scoped = (engine as any).createContext(as('zhang'));
      const one = async () => {
        const unit = await scoped.beginTransaction();
        const mark = async () => markOf('order', (await unit.ctx.object('order').insert({ name: 'o' })).id);
        const marks = [await mark()];
        d.reads.length = 0;
        marks.push(await mark());
        expect(asked()).toEqual([]);
        await scoped.commitTransaction(unit.handle);
        return marks;
      };
      expect(await one()).toEqual(['east', 'east']);
      d.storeFor('sys_user').get('zhang')!.primary_business_unit_id = 'south_sales';
      expect(await one()).toEqual(['south', 'south']);
    });

    it('a hook of the write that moves a person reads before and after it', async () => {
      const marks: Array<string | null> = [];
      const note = async () => { marks.push(await marked('order', { name: 'hook', owner_id: 'zhang' }, as('zhang'))); };
      engine.registerHook('beforeUpdate', note, { object: 'sys_user' } as any);
      engine.registerHook('afterUpdate', note, { object: 'sys_user' } as any);
      await inOne(async (context) => { await create('order', { name: 'o' }, context); await moveOwnerTo('south_sales', context); });
      expect(marks).toEqual(['east', 'south']);
    });

    it('keeps no read that failed, and ends with the transaction', async () => {
      const find = d.driver.find;
      await inOne(async (context) => {
        d.driver.find = async (o: string, ...rest: any[]) => { if (o === 'sys_user') throw new Error('gone'); return find(o, ...rest); };
        await expect(create('order', { name: 'o' }, context)).rejects.toThrow('gone');
        d.driver.find = find;
        expect(await markedAsAsked('order', { name: 'o' }, context)).toBe('east');
      });
      d.storeFor('sys_user').get('zhang')!.primary_business_unit_id = 'south_sales';
      expect(await inOne((context) => marked('order', { name: 'o' }, context))).toBe('south');
      expect(await markedAsAsked('order', { name: 'o' }, as('zhang'))).toBe('south');
    });
  });

  describe('[#46524] one request', () => {
    /** Outside every request: what runs in it opens a request of its own. */
    const elsewhere = new AsyncResource('another-request');
    const request = <T,>(body: () => Promise<T>) => withRequestGrantRows(body);
    const other = <T,>(body: () => Promise<T>) => elsewhere.runInAsyncScope(() => request(body));
    const mark = (user = 'zhang', extra: Row = {}) => marked('order', { name: 'o', ...extra }, as(user));
    /** How often the companies of an organization were read since the last call. */
    const unitReads = () => d.reads.splice(0).filter((r) => r.object === 'sys_business_unit' && r.ast.where?.kind === 'company').length;
    const setUnit = (id: string, data: Row, context: any = SYSTEM) =>
      engine.update('sys_business_unit', { id, ...data } as any, { context } as any);
    // The engine's write counts are the process's: a raw command of an earlier case must be long over.
    const real = performance.now.bind(performance);
    let ahead = 0;
    beforeEach(() => { ahead += 3_600_000; vi.spyOn(performance, 'now').mockImplementation(() => real() + ahead); });
    afterEach(() => { vi.restoreAllMocks(); });

    it('reads the companies once for all it creates, and the person each time; outside one, each create reads', async () => {
      await request(async () => {
        d.reads.length = 0;
        for (let i = 0; i < 4; i++) expect(await mark()).toBe('east');
        expect(d.reads.filter((r) => r.object === 'sys_user').length).toBeGreaterThanOrEqual(4);
        expect(unitReads()).toBe(1);
        d.storeFor('sys_user').get('zhang')!.primary_business_unit_id = 'south_sales';
        expect(await mark()).toBe('south');
      });
      unitReads();
      for (let i = 0; i < 2; i++) await mark();
      expect(unitReads()).toBe(2);
      await other(async () => { await mark(); });
      expect(unitReads()).toBe(1);
    });

    it('puts on each of its rows the company of that row, one by one, in a batch and in two organizations', async () => {
      d.storeFor('sys_business_unit').get('foreign')!.parent_business_unit_id = null;
      d.storeFor('sys_user').set('wei', { id: 'wei', name: 'wei', primary_business_unit_id: 'foreign' });
      await request(async () => {
        expect([await mark('zhang'), await mark('chen'), await mark('head'), await mark('zhang')]).toEqual(['east', 'south', null, 'east']);
        const rows = await engine.insert('order', ['zhang', 'chen', 'head', 'chen'].map((owner_id) => ({ name: 'o', owner_id })) as any, { context: SYSTEM } as any) as Row[];
        expect(rows.map((row) => markOf('order', row.id))).toEqual(['east', 'south', null, 'south']);
        const abroad = await create('order', { name: 'o' }, { ...as('wei'), tenantId: 'org_2' });
        expect(markOf('order', abroad.id)).toBe('foreign');
        expect(await mark('chen')).toBe('south');
      });
    });

    it('reads a unit again that it made, moved, changed or deleted, the first company of an organization among them', async () => {
      for (const id of ['group', 'east', 'south']) d.storeFor('sys_business_unit').get(id)!.kind = 'division';
      await request(async () => {
        expect(await mark()).toBe(null);
        await setUnit('east', { kind: 'company' });
        expect(await mark(), 'the first company').toBe('east');
        await engine.insert('sys_business_unit', { id: 'north', name: 'north', kind: 'company', parent_business_unit_id: 'group', organization_id: ORG } as any, { context: SYSTEM } as any);
        await setUnit('east_sales', { parent_business_unit_id: 'north' });
        expect(await mark(), 'made and moved').toBe('north');
        await engine.update('sys_business_unit', { kind: 'department' } as any, { where: { name: 'north' }, multi: true, context: SYSTEM } as any);
        expect(await mark(), 'by a condition').toBe(null);
        await setUnit('north', { kind: 'company' });
        expect(await mark()).toBe('north');
        await engine.delete('sys_business_unit', { where: { id: 'east_sales' }, context: SYSTEM } as any);
        expect(await mark(), 'deleted').toBe(null);
      });
    });

    it('a hook of the write that moves a unit reads before and after it', async () => {
      const marks: Array<string | null> = [];
      const note = async () => { marks.push(await mark()); };
      engine.registerHook('beforeUpdate', note, { object: 'sys_business_unit' } as any);
      engine.registerHook('afterUpdate', note, { object: 'sys_business_unit' } as any);
      await request(async () => {
        marks.push(await mark());
        await setUnit('east_sales', { parent_business_unit_id: 'south' });
        marks.push(await mark());
      });
      expect(marks).toEqual(['east', 'east', 'south', 'south']);
    });

    describe('beside a transaction of another request that moves a unit', () => {
      /** Units as committed: a write waits in the open transaction, and another connection reads the old row until it ends. */
      const apart = () => {
        let waiting: Array<() => void> = [];
        const update = d.driver.update;
        d.driver.update = async (o: string, id: string, data: Row, options: any) => {
          if (o !== 'sys_business_unit') return update(o, id, data, options);
          waiting.push(() => { d.storeFor(o).set(id, { ...d.storeFor(o).get(id), ...data }); });
          return { ...d.storeFor(o).get(id), ...data };
        };
        d.driver.beginTransaction = async () => ({});
        d.driver.commit = async () => { for (const write of waiting.splice(0)) write(); };
        d.driver.rollback = async () => { waiting = []; };
      };
      const gate = () => { let open!: () => void; const shut = new Promise<void>((r) => { open = r; }); return { shut, open }; };

      it('where the write names it in its options alone, too', async () => {
        apart();
        await request(async () => {
          expect(await mark()).toBe('east');
          const scoped = (engine as any).createContext(SYSTEM);
          const unit = await other(() => scoped.beginTransaction()) as any;
          await other(() => engine.update('sys_business_unit', { id: 'east_sales', parent_business_unit_id: 'south' } as any, { context: SYSTEM, transaction: unit.handle } as any));
          unitReads();
          expect([await mark(), await mark()]).toEqual(['east', 'east']);
          expect(unitReads(), 'nothing is kept while it is open').toBe(2);
          await other(() => scoped.commitTransaction(unit.handle));
          expect(await mark()).toBe('south');
        });
      });

      it.each([['commit', 'south'], ['rollback', 'east']])('reads for itself while it is open, and again after its %s', async (end, after) => {
        apart();
        const wrote = gate();
        const mayEnd = gate();
        await request(async () => {
          expect(await mark()).toBe('east');
          const unit = other(() => engine.transaction(async (trx: any) => {
            await setUnit('east_sales', { parent_business_unit_id: 'south' }, { ...SYSTEM, ...trx });
            wrote.open();
            await mayEnd.shut;
            if (end === 'rollback') throw new Error('back');
          }, SYSTEM as any)).catch((error: Error) => { if (error.message !== 'back') throw error; });
          await wrote.shut;
          unitReads();
          expect([await mark(), await mark()]).toEqual(['east', 'east']);
          expect(unitReads(), 'nothing is kept while it is open').toBe(2);
          mayEnd.open();
          await unit;
          expect(await mark()).toBe(after);
          expect(unitReads(), 'read again after its end').toBe(1);
          expect(await mark()).toBe(after);
          expect(unitReads(), 'and kept from there on').toBe(0);
        });
      });

      /** A raw command that moves the unit: at once, or with the transaction it names. */
      const raw = () => {
        const moved = () => { d.storeFor('sys_business_unit').get('east_sales')!.parent_business_unit_id = 'south'; };
        const ending: Array<() => void> = [];
        d.driver.execute = async (_sql: string, _params: unknown, options?: { transaction?: unknown }) => {
          if (options?.transaction) ending.push(moved); else moved();
        };
        d.driver.beginTransaction = async () => ({});
        d.driver.commit = async () => { for (const end of ending.splice(0)) end(); };
        d.driver.rollback = async () => { ending.length = 0; };
      };
      const MOVE = 'UPDATE sys_business_unit SET parent_business_unit_id = …';

      it('a raw command outside a transaction drops them once', async () => {
        raw();
        await request(async () => {
          expect(await mark()).toBe('east');
          await other(() => engine.execute(MOVE));
          unitReads();
          expect([await mark(), await mark()]).toEqual(['south', 'south']);
          expect(unitReads()).toBe(1);
        });
      });

      it.each([['commit', 'south'], ['rollback', 'east']] as const)('a raw command in a transaction begun by hand drops them at its %s', async (end, after) => {
        raw();
        await request(async () => {
          expect(await mark()).toBe('east');
          const scoped = (engine as any).createContext(SYSTEM);
          const unit = await other(() => scoped.beginTransaction()) as any;
          await other(() => engine.execute(MOVE, { transaction: unit.handle }));
          ahead += 31_000;
          unitReads();
          expect([await mark(), await mark()]).toEqual(['east', 'east']);
          expect(unitReads(), 'nothing is kept while it is open').toBe(2);
          await other(() => scoped[`${end}Transaction`](unit.handle));
          expect([await mark(), await mark()]).toEqual([after, after]);
          expect(unitReads(), 'read once after its end').toBe(1);
        });
      });

      it('a raw command in a transaction the engine runs is seen at its commit', async () => {
        raw();
        await request(async () => {
          expect(await mark()).toBe('east');
          await other(() => engine.transaction(async (trx: any) => {
            await engine.execute(MOVE, { transaction: trx.transaction });
            expect(await mark()).toBe('east');
          }, SYSTEM as any) as Promise<void>);
          expect(await mark()).toBe('south');
        });
      });
    });

    it('a transaction is not answered from what the request read, nor the request from what a transaction read', async () => {
      await request(async () => {
        await mark();
        unitReads();
        await engine.transaction(async (trx: any) => {
          for (let i = 0; i < 2; i++) await marked('order', { name: 'o' }, { ...as('zhang'), ...trx });
          expect(unitReads()).toBe(1);
          const handle = trx.transaction;
          handle.transaction = async (body: (nested: object) => Promise<unknown>) => body({});
          await runInSavepoint(engine, async () => { for (let i = 0; i < 2; i++) await marked('order', { name: 'o' }, { ...as('zhang'), ...trx }); });
          expect(unitReads(), 'a savepoint keeps nothing').toBe(2);
        }, as('zhang') as any);
        await mark();
        expect(unitReads()).toBe(0);
      });
    });

    it('two engines in one request each answer from their own units, and each reads them once', async () => {
      const first = { engine, d };
      await boot();
      const second = { engine, d };
      second.d.storeFor('sys_business_unit').get('east_sales')!.parent_business_unit_id = 'south';
      const through = (one: typeof first) => { ({ engine, d } = one); return mark(); };
      await request(async () => {
        for (let i = 0; i < 2; i++) {
          expect(await through(first)).toBe('east');
          expect(await through(second)).toBe('south');
        }
      });
      for (const one of [first, second]) { ({ d } = one); expect(unitReads()).toBe(1); }
    });

    it('asks again after 30 seconds, for a change another server made', async () => {
      await request(async () => {
        expect(await mark()).toBe('east');
        d.storeFor('sys_business_unit').get('east_sales')!.parent_business_unit_id = 'south';
        ahead += 29_000;
        expect(await mark()).toBe('east');
        ahead += 2_000;
        expect(await mark()).toBe('south');
      });
    });

    it.each([
      ['a write', () => setUnit('east', { name: 'x' }, { ...SYSTEM, transaction: {} })],
      ['a raw command', () => engine.execute('UPDATE sys_business_unit SET …', { transaction: {} })],
    ])('keeps nothing for 30 seconds after %s in a transaction this engine did not open, whose end it is not told', async (_, write) => {
      await request(async () => {
        await mark();
        await write();
        unitReads();
        for (let i = 0; i < 2; i++) await mark();
        expect(unitReads()).toBe(2);
        ahead += 31_000;
        for (let i = 0; i < 2; i++) await mark();
        expect(unitReads()).toBe(1);
      });
    });

    it('keeps no read of the units that failed', async () => {
      const find = d.driver.find;
      await request(async () => {
        d.driver.find = async (o: string, ...rest: any[]) => { if (o === 'sys_business_unit') throw new Error('gone'); return find(o, ...rest); };
        await expect(mark()).rejects.toThrow('gone');
        d.driver.find = find;
        expect(await mark()).toBe('east');
      });
    });
  });

  it('does not move when the owner or the source changes, and a caller\'s update cannot set it', async () => {
    const opportunity = await create('opportunity', { name: 'o', owner_id: 'zhang' }, as('zhang'));
    await engine.update('opportunity', { id: opportunity.id, owner_id: 'chen' } as any, { context: as('zhang') } as any);
    expect(markOf('opportunity', opportunity.id)).toBe('east');
    await engine.update('opportunity', { id: opportunity.id, owning_company_id: 'south', name: 'renamed' } as any, { context: as('zhang') } as any);
    expect(d.storeFor('opportunity').get(opportunity.id)).toMatchObject({ name: 'renamed', owning_company_id: 'east' });
  });

  describe('a system write', () => {
    const forRecord = (object: string, id: string, extra: Row = {}) => withTriggeringRecord({ ...SYSTEM, ...extra }, { object, id });
    const south = async () => (await create('order', { name: 'so', owner_id: 'chen' }, as('chen'))).id as string;

    it('takes its owner\'s company, or the acting person\'s where the record has no owner', async () => {
      expect(await markedAsAsked('opportunity', { name: 'a', owner_id: 'zhang' }, SYSTEM)).toBe('east');
      expect(await markedAsAsked('opportunity', { name: 'b' }, { ...SYSTEM, userId: 'chen' })).toBe('south');
      expect(await markedAsAsked('opportunity', { name: 'c' }, SYSTEM)).toBeNull();
    });

    it('takes the company of the record that triggered it before its owner\'s', async () => {
      const order = await south();
      d.reads.length = 0;
      expect(await marked('opportunity', { name: 'a', owner_id: 'zhang' }, forRecord('order', order))).toBe('south');
      expect(d.reads.map((r) => r.object)).toEqual(['sys_business_unit', 'order']);
      expect(await markedAsAsked('opportunity', { name: 'b' }, forRecord('order', order, { userId: 'zhang' }))).toBe('south');
    });

    it('takes a named company, a source document and a master before the triggering record', async () => {
      const order = await south();
      const account = await create('account', { name: 'a', owner_id: 'zhang' }, as('zhang'));
      const east = await create('opportunity', { name: 'o', owner_id: 'zhang' }, as('zhang'));
      expect(await markedAsAsked('opportunity', { name: 'n', owning_company_id: 'east' }, forRecord('order', order))).toBe('east');
      expect(await markedAsAsked('quote', { name: 'q', account: account.id, opportunity: east.id }, forRecord('order', order))).toBe('east');
      expect(await markedAsAsked('contact', { name: 'c', account: account.id }, forRecord('order', order))).toBe('east');
      // Declared sources that are empty: the triggering record, never the master.
      expect(await markedAsAsked('quote', { name: 'q2', account: account.id }, forRecord('order', order))).toBe('south');
    });

    it('passes over a triggering record that answers nothing: no mark, no such record, no such object, a platform object', async () => {
      const unmarked = await create('order', { name: 'h', owner_id: 'head' }, as('head'));
      for (const [object, id] of [['order', unmarked.id], ['order', 'gone'], ['no_such_object', 'x'], ['sys_user', 'chen']]) {
        expect([object, await markedAsAsked('opportunity', { name: 'a', owner_id: 'zhang' }, forRecord(object, id))]).toEqual([object, 'east']);
      }
    });

    it('judges the triggering record\'s company in the organization the write names', async () => {
      d.storeFor('order').set('theirs', { id: 'theirs', name: 'x', organization_id: 'org_2', owning_company_id: 'foreign' });
      d.reads.length = 0;
      expect(await markedAsAsked('opportunity', { name: 'a', owner_id: 'zhang' }, forRecord('order', 'theirs'))).toBe('east');
      for (const read of d.reads.filter((r) => r.object === 'sys_business_unit')) expect(read.ast.where.organization_id).toBe(ORG);
    });

    it('takes the company a deleted record had, judged as a stored one is', async () => {
      const after = (deletedCompany: string) => withTriggeringRecord(SYSTEM, { object: 'order', id: 'deleted', deletedCompany });
      expect(await markedAsAsked('opportunity', { name: 'a', owner_id: 'zhang' }, after('south'))).toBe('south');
      expect(await markedAsAsked('opportunity', { name: 'b', owner_id: 'zhang' }, after('finance'))).toBe('east');
    });

    it('a person\'s create, an action body\'s among them, never asks the triggering record', async () => {
      const order = await south();
      const record = { object: 'order', id: order };
      const action = appAuthoredSystemContext('action', { userId: 'zhang', tenantId: ORG } as any);
      expect(await markedAsAsked('opportunity', { name: 'a', owner_id: 'zhang' }, action)).toBe('east');
      expect(await markedAsAsked('opportunity', { name: 'b', owner_id: 'zhang' }, withTriggeringRecord(action, record))).toBe('east');
      expect(await markedAsAsked('opportunity', { name: 'c', owner_id: 'zhang' }, withTriggeringRecord(as('zhang'), record))).toBe('east');
    });

    it('in an organization with no company unit reads the units once and writes nothing', async () => {
      const order = await south();
      for (const unit of d.storeFor('sys_business_unit').values()) if (unit.organization_id === ORG) unit.kind = 'department';
      d.reads.length = 0;
      expect(await marked('opportunity', { name: 'a', owner_id: 'zhang' }, forRecord('order', order))).toBeNull();
      expect(d.reads.map((r) => r.object)).toEqual(['sys_business_unit']);
    });
  });

  describe('a record an app\'s hook creates as the system', () => {
    const hooked = (event: string, object: string, body: Row = {}) => {
      const made: Array<string | null> = [];
      bindHooksToEngine(engine, [{ name: `h_${event}`, object, events: [event], runAs: 'system', priority: 100, handler: async (ctx: any) => {
        const row = await ctx.api.object('opportunity').insert({ name: 'made', owner_id: 'zhang', ...body });
        made.push(markOf('opportunity', row.id));
      } }] as any, { packageId: 'app' });
      return made;
    };

    it.each(['afterInsert', 'beforeUpdate', 'afterUpdate', 'beforeDelete', 'afterDelete'])('%s: takes the company of the record that fired it', async (event) => {
      const made = hooked(event, 'order');
      const order = await create('order', { name: 'so', owner_id: 'chen' }, as('chen'));
      if (event.endsWith('Update')) await engine.update('order', { id: order.id, name: 'n' } as any, { context: as('chen') } as any);
      if (event.endsWith('Delete')) await engine.delete('order', { where: { id: order.id }, context: as('chen') } as any);
      expect(made).toEqual(['south']);
    });

    it('beforeInsert: its record has no company yet, so the owner\'s; under a flow\'s write, the flow\'s record', async () => {
      const made = hooked('beforeInsert', 'order');
      await create('order', { name: 'so', owner_id: 'chen' }, as('chen'));
      expect(made).toEqual(['east']);
      const south = d.storeFor('order').values().next().value!.id;
      await create('order', { name: 'so2', owner_id: 'zhang' }, withTriggeringRecord(SYSTEM, { object: 'order', id: south }));
      expect(made).toEqual(['east', 'south']);
    });

    it('takes the record as stored, whatever an earlier hook left on the context', async () => {
      bindHooksToEngine(engine, [{ name: 'shapes', object: 'order', events: ['afterInsert'], priority: 10,
        handler: async (ctx: any) => { ctx.result = { ok: true }; } }] as any, { packageId: 'other_app' });
      const made = hooked('afterInsert', 'order');
      await create('order', { name: 'so', owner_id: 'chen' }, as('chen'));
      expect(made).toEqual(['south']);
    });

    describe('with `batch: true`', () => {
      const batchHooked = (work: (ctx: any) => Promise<unknown> = async () => undefined) => {
        const sizes: number[] = [];
        bindHooksToEngine(engine, [{ name: 'batch', object: 'order', events: ['afterInsert'], runAs: 'system', batch: true,
          handler: async (ctx: any) => { sizes.push(ctx.records.length); await work(ctx); } }] as any, { packageId: 'app' });
        return sizes;
      };
      const makes = (ctx: any) => ctx.api.object('opportunity').insert({ name: 'made', owner_id: 'zhang' });
      const madeOnes = () => [...d.storeFor('opportunity').values()].map((r) => r.owning_company_id ?? null);
      const two = [{ name: 'a', owner_id: 'chen' }, { name: 'b', owner_id: 'chen' }];

      it('a hook that creates nothing runs, for one record and for more, and the insert is stored', async () => {
        const sizes = batchHooked();
        await create('order', { name: 'one', owner_id: 'chen' }, as('chen'));
        await engine.insert('order', two as any, { context: as('chen') } as any);
        expect(sizes).toEqual([1, 2]);
        expect(d.storeFor('order').size).toBe(3);
      });

      it('a batch of one: the company of its record', async () => {
        batchHooked(makes);
        await create('order', { name: 'one', owner_id: 'chen' }, as('chen'));
        expect(madeOnes()).toEqual(['south']);
      });

      it('a batch of more names no one record: the owner\'s, and under a flow\'s write the flow\'s record', async () => {
        const order = (await create('order', { name: 'so', owner_id: 'chen' }, as('chen'))).id;
        batchHooked(makes);
        await engine.insert('order', two as any, { context: as('chen') } as any);
        expect(madeOnes()).toEqual(['east']);
        await engine.insert('order', two as any, { context: withTriggeringRecord(SYSTEM, { object: 'order', id: order }) } as any);
        expect(madeOnes()).toEqual(['east', 'south']);
      });
    });
  });

  describe('a company the write names', () => {
    it('wins over every other answer', async () => {
      const order = await create('order', { name: 'so', owner_id: 'chen' }, as('chen'));
      const account = await create('account', { name: 'a', owner_id: 'chen' }, as('chen'));
      expect(await markedAsAsked('quote', { name: 'q', account: account.id, order: order.id, owner_id: 'chen', owning_company_id: 'east' }, as('chen'))).toBe('east');
      expect(await markedAsAsked('opportunity', { name: 's', owning_company_id: 'south' }, SYSTEM)).toBe('south');
    });

    it.each([['group'], ['finance']])('is refused where it is %s: the top unit of the group, a department', async (unit) => {
      for (const context of [as('zhang'), SYSTEM]) {
        const refusal = await refusalOf(create('opportunity', { name: 'a', owning_company_id: unit }, context));
        expect(refusal).toMatchObject({ code: 'VALIDATION_FAILED', fields: [['owning_company_id', 'invalid_value']] });
      }
      expect(d.storeFor('opportunity').size).toBe(0);
    });

    it('is held until the record is committed, and refused where it was deleted meanwhile; the platform\'s own answer is not held', async () => {
      const held: string[] = [];
      let gone = false;
      d.driver.rowHoldFor = (object: string, hold: string) => async (query: any, options: any) => {
        held.push(`${hold} ${object} ${query.where.id.$in ?? query.where.id}`);
        return gone ? [] : d.driver.find(object, query, options);
      };
      expect(await markedAsAsked('opportunity', { name: 'A', owning_company_id: 'south' }, as('zhang'))).toBe('south');
      expect(held).toEqual(['keep sys_business_unit south']);
      held.length = 0;
      expect(await markedAsAsked('opportunity', { name: 'B' }, as('zhang'))).toBe('east');
      expect(held).toEqual([]);
      gone = true;
      expect(await refusalOf(create('opportunity', { name: 'C', owning_company_id: 'south' }, as('zhang'))))
        .toMatchObject({ fields: [['owning_company_id', 'reference_not_found']] });
      expect([...d.storeFor('opportunity').values()].map((row) => row.name)).toEqual(['A', 'B']);
    });

    it('is refused in the preview as in the write', async () => {
      const verdict: any = await engine.validate('opportunity', { name: 'a', owning_company_id: 'finance' } as any, { context: as('zhang') } as any);
      expect(JSON.stringify(verdict)).toContain('owning_company_id');
      expect(verdict.valid).toBe(false);
    });

    it('is not the guest\'s to name: it is dropped, and the record takes its source\'s', async () => {
      const order = await create('order', { name: 'O', owner_id: 'chen' }, as('chen'));
      const account = await create('account', { name: 'a', owner_id: 'zhang' }, as('zhang'));
      const guest = { principalKind: 'guest', tenantId: ORG, positions: ['guest'], permissions: [] };
      expect(await markedAsAsked('order', { name: 'G', owning_company_id: 'east' }, guest)).toBeNull();
      expect(await markedAsAsked('quote', { name: 'G', account: account.id, order: order.id, owning_company_id: 'east' }, guest)).toBe('south');
    });

    it('refuses its own row of a partial batch and lets the others land', async () => {
      const results: any[] = await engine.insertMany('opportunity', [
        { name: 'a', owner_id: 'zhang' }, { name: 'b', owning_company_id: 'finance' }, { name: 'c', owner_id: 'chen' },
      ] as any, { context: as('zhang') } as any);
      expect(results.map((r) => r.ok)).toEqual([true, false, true]);
      expect([...d.storeFor('opportunity').values()].map((r) => r.owning_company_id)).toEqual(['east', 'south']);
    });
  });

  // ⛔ A unit of another organization is never read, by a system write too: it
  // answers exactly as a unit that does not exist.
  describe('a unit of another organization', () => {
    const sameButForTheId = async (write: (unit: string) => Promise<unknown>) => {
      const foreign = await refusalOf(write('foreign'));
      const missing = await refusalOf(write('no_such_unit'));
      expect({ ...foreign, message: foreign.message.replaceAll('foreign', '*') })
        .toEqual({ ...missing, message: missing.message.replaceAll('no_such_unit', '*') });
      expect(foreign.fields.map(([field]: [string]) => field)).toEqual(['owning_company_id']);
    };
    const noForeignRead = () => {
      const units = d.reads.filter((r) => r.object === 'sys_business_unit');
      expect(units.length).toBeGreaterThan(0);
      for (const read of units) expect([read.options?.tenantId, read.ast.where.organization_id]).toContain(ORG);
    };
    beforeEach(() => engine.setTenancyPostureProvider(() => 'isolated'));

    it.each([['a system write', SYSTEM], ['a caller', as('zhang')]])('on create, by %s', async (_who, context) => {
      await sameButForTheId((unit) => create('opportunity', { name: 'a', owning_company_id: unit }, context));
      noForeignRead();
      expect(d.storeFor('opportunity').size).toBe(0);
    });

    it('on create, by a system write whose row names that organization itself', async () => {
      await sameButForTheId((unit) => create('opportunity', { name: 'a', organization_id: 'org_2', owning_company_id: unit }, SYSTEM));
      expect(d.reads.filter((r) => r.object === 'sys_business_unit')).toEqual([]);
    });

    it('on update, by a system write, by id and by predicate', async () => {
      const row = await create('opportunity', { name: 'a', owner_id: 'zhang' }, as('zhang'));
      d.reads.length = 0;
      await sameButForTheId((unit) => engine.update('opportunity', { id: row.id, owning_company_id: unit } as any, { context: SYSTEM } as any));
      await sameButForTheId((unit) => engine.update('opportunity', { owning_company_id: unit } as any, { where: { name: 'a' }, multi: true, context: SYSTEM } as any));
      noForeignRead();
      expect(markOf('opportunity', row.id)).toBe('east');
    });

    it('by a system write that names no organization: the record\'s decides', async () => {
      const row = await create('opportunity', { name: 'a', owner_id: 'zhang' }, as('zhang'));
      const context = { isSystem: true, positions: [], permissions: [] };
      await sameButForTheId((unit) => engine.update('opportunity', { id: row.id, owning_company_id: unit } as any, { context } as any));
      await engine.update('opportunity', { id: row.id, owning_company_id: 'south' } as any, { context } as any);
      expect(markOf('opportunity', row.id)).toBe('south');
    });

    it('by a system write where neither the context nor the record names one: only a unit without an organization is found', async () => {
      const context = { isSystem: true, positions: [], permissions: [] };
      define({ name: 'rate', tenancy: { enabled: false }, fields: { name } });
      d.storeFor('sys_business_unit').set('own', { id: 'own', name: 'own', kind: 'company', parent_business_unit_id: null, organization_id: null });
      for (const posture of ['isolated', 'single'] as const) {
        engine.setTenancyPostureProvider(() => posture);
        d.reads.length = 0;
        await sameButForTheId((unit) => create('rate', { name: 'r', owning_company_id: unit }, context));
        const { id } = await create('rate', { name: 'r', owning_company_id: 'own' }, context);
        expect(markOf('rate', id)).toBe('own');
        await sameButForTheId((unit) => engine.update('rate', { id, owning_company_id: unit } as any, { context } as any));
        const units = d.reads.filter((r) => r.object === 'sys_business_unit');
        expect(units.length).toBeGreaterThan(0);
        for (const read of units) expect(read.ast.where).toHaveProperty('organization_id', null);
      }
    });

    it('by a system write on a deployment without a wall, where the driver scopes no read', async () => {
      engine.setTenancyPostureProvider(() => 'single');
      const row = await create('opportunity', { name: 'a', owner_id: 'zhang' }, as('zhang'));
      d.reads.length = 0;
      await sameButForTheId((unit) => create('opportunity', { name: 'b', owning_company_id: unit }, SYSTEM));
      await sameButForTheId((unit) => engine.update('opportunity', { id: row.id, owning_company_id: unit } as any, { context: SYSTEM } as any));
      expect(d.reads.filter((r) => r.object === 'sys_business_unit').map((r) => r.options?.tenantId)).not.toContain(ORG);
      noForeignRead();
    });
  });

  it('a system update to a company of the organization lands; one to a department is refused; the stored value passes', async () => {
    const row = await create('opportunity', { name: 'a', owner_id: 'zhang' }, as('zhang'));
    const update = (patch: Row) => engine.update('opportunity', { id: row.id, ...patch } as any, { context: SYSTEM } as any);
    await update({ owning_company_id: 'south' });
    expect(markOf('opportunity', row.id)).toBe('south');
    expect((await refusalOf(update({ owning_company_id: 'finance' }))).fields).toEqual([['owning_company_id', 'invalid_value']]);
    d.storeFor('sys_business_unit').get('south')!.kind = 'division';
    await update({ owning_company_id: 'south', name: 'b' });
    expect(d.storeFor('opportunity').get(row.id)!.name).toBe('b');
    await update({ owning_company_id: null });
    expect(markOf('opportunity', row.id)).toBeNull();
  });

  it('leaves the objects the platform stamps no company on alone', async () => {
    define({ name: 'stock', ownership: 'business_unit', sharingModel: 'public_read', fields: { name } });
    define({ name: 'code', ownership: 'none', sharingModel: 'public_read', fields: { name } });
    define({ name: 'remote', external: { remoteName: 'remote' }, fields: { name } });
    expect(['opportunity', 'stock', 'code', 'remote', 'sys_user', 'not_registered'].map((o) => carriesOwningCompany(engine.registry.getObject(o))))
      .toEqual([true, false, false, false, false, false]);
    expect(await markedAsAsked('stock', { name: 's' }, as('zhang'))).toBeNull();
    // No such field there, so a caller who names it is told so.
    await expect(create('stock', { name: 's', owning_company_id: 'east' }, as('zhang'))).rejects.toThrow("Unknown field 'owning_company_id'");
  });
});
