// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// An external member reads a record without an owner only by a row rule
// (ADR-0090 D11), at every read door and every write door, on a real boot.
//
// The matrix: the three sharing models by the four ways a business object ends
// up with no owner column, read and written by three people who hold the SAME
// object grants (read, create, edit, delete, export):
//
//   - `external`  an external member with no row rule: no record;
//   - `ruled`     an external member whose set carries `region == 'open'`:
//                 the open record, and never the closed one;
//   - `member`    an ordinary member, the control: every record, as the
//                 object's sharing model says.
//
// Each object holds two records, one per region. The write cases leave the
// synced objects out: no one writes those, whatever they hold. ⚠️ No test title states a value.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import {
  addPerson, externalUnownedSecurity, externalUnownedStack, ownEntriesSet, plainSet, ruleSet, UNOWNED, type Person,
} from './fixtures/external-unowned-rows-fixture.js';

const SYS = { isSystem: true } as const;
type Row = Record<string, any>;
type Who = 'external' | 'ruled' | 'member';
const WHO: readonly Who[] = ['external', 'ruled', 'member'];
const WRITABLE = UNOWNED.filter(({ kind }) => kind !== 'synced');
const rowsOf = (body: any): Row[] => body?.records ?? body?.data ?? (Array.isArray(body) ? body : []);
const parse = (text: string): any => { try { return JSON.parse(text); } catch { return text; } };

describe('an external member and a record without an owner: every door, every sharing model', () => {
  let stack: VerifyStack;
  let ql: any;
  let organization = '';
  const people = {} as Record<Who | 'author', Person>;
  /** Object → region → record id. */
  const rows: Record<string, Record<'open' | 'closed', string>> = {};

  const insert = async (object: string, data: Row): Promise<string> =>
    String((await ql.insert(object, { ...data, organization_id: organization }, { context: SYS })).id);
  const as = (who: Who | 'author', method: string, path: string, body?: unknown) => stack.apiAs(people[who].token, method, path, body as never);
  const json = async (res: Response) => parse(await res.text());

  beforeAll(async () => {
    stack = await bootStack(externalUnownedStack as never, { security: externalUnownedSecurity(), extraPlugins: [new MCPServerPlugin()] });
    ql = await stack.kernel.getServiceAsync('objectql');
    organization = String((await ql.find('sys_organization', { limit: 1, context: SYS }))[0].id);
    people.external = await addPerson(stack, 'external', 'external', plainSet);
    people.ruled = await addPerson(stack, 'ruled', 'external', ruleSet);
    people.member = await addPerson(stack, 'member', 'member', plainSet);
    people.author = await addPerson(stack, 'author', 'external', ownEntriesSet);
    for (const { name } of UNOWNED) {
      rows[name] = {
        open: await insert(name, { name: 'needle open', region: 'open', amount: 1 }),
        closed: await insert(name, { name: 'needle closed', region: 'closed', amount: 10 }),
      };
    }
  }, 180_000);

  afterAll(async () => {
    await stack?.stop?.();
  });

  it('CONTROL: none of the objects has an owner column', () => {
    const owned = UNOWNED.filter(({ name }) => 'owner_id' in ql.getSchema(name).fields).map((o) => o.name);
    expect(owned).toEqual([]);
  });

  /** What one person is answered at each read door of one object. */
  async function reads(who: Who, object: string): Promise<Row> {
    const mcp = async (name: string, args: Row) => {
      const res = await stack.api('/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${people[who].token}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      });
      return parse((await json(res))?.result?.content?.[0]?.text ?? '');
    };
    const aggregations = [{ function: 'count', alias: 'n' }, { function: 'sum', field: 'amount', alias: 'total' }];
    const list = await json(await as(who, 'GET', `/data/${object}?limit=50`));
    const [totals] = rowsOf(await json(await as(who, 'POST', `/data/${object}/query`, { aggregations })));
    const search = await json(await as(who, 'GET', `/search?q=needle&objects=${object}`));
    const analytics = await json(await as(who, 'POST', '/analytics/query', { cube: object, measures: ['count'] }));
    const viaMcp = await mcp('query_records', { objectName: object });
    const [mcpTotals] = (await mcp('aggregate_records', { objectName: object, aggregations }))?.rows ?? [];
    const byId = async (region: 'open' | 'closed') => (await as(who, 'GET', `/data/${object}/${rows[object][region]}`)).status;
    return {
      list: rowsOf(list).map((r) => r.region).sort(),
      listTotal: list.total,
      openById: await byId('open'),
      closedById: await byId('closed'),
      count: totals?.n,
      sum: totals?.total ?? 0,
      listSearch: rowsOf(await json(await as(who, 'GET', `/data/${object}?search=needle`))).length,
      globalSearch: new Set(JSON.stringify(search).match(/needle (open|closed)/g) ?? []).size,
      csv: ((await (await as(who, 'GET', `/data/${object}/export?format=csv`)).text()).match(/needle/g) ?? []).length,
      analytics: (analytics?.data?.rows ?? analytics?.rows)?.[0]?.count,
      mcpRows: rowsOf(viaMcp).length,
      mcpCount: mcpTotals?.n,
    };
  }

  const answer = (list: string[], sum: number, openById: number, closedById: number) => ({
    list, listTotal: list.length, openById, closedById, count: list.length, sum, listSearch: list.length,
    globalSearch: list.length, csv: list.length, analytics: list.length, mcpRows: list.length, mcpCount: list.length,
  });

  it('reads: no record without a row rule, the rule’s records with one, and every record for a member', async () => {
    const seen: Row = {};
    const expected: Row = {};
    for (const { name } of UNOWNED) {
      const answers = await Promise.all(WHO.map((who) => reads(who, name)));
      WHO.forEach((who, i) => { seen[`${name} · ${who}`] = answers[i]; });
      expected[`${name} · external`] = answer([], 0, 404, 404);
      expected[`${name} · ruled`] = answer(['open'], 1, 200, 404);
      expected[`${name} · member`] = answer(['closed', 'open'], 11, 200, 200);
    }
    expect(seen).toEqual(expected);
  }, 60_000);

  /** One write as the engine's `multi` form, answered by what it left in the store. */
  async function bulk(who: Who, object: string, id: string, verb: 'update' | 'delete'): Promise<'written' | 'untouched'> {
    const options = { where: { id: { $in: [id] } }, multi: true, context: people[who].context };
    try {
      if (verb === 'update') await ql.update(object, { name: 'bulk' }, options);
      else await ql.delete(object, options);
    } catch (e) {
      expect((e as { code?: string }).code).toMatch(/^(RECORD_NOT_FOUND|PERMISSION_DENIED|FORBIDDEN)$/);
    }
    const [row] = await ql.find(object, { where: { id }, context: SYS });
    return verb === 'update' ? (row?.name === 'bulk' ? 'written' : 'untouched') : row ? 'untouched' : 'written';
  }

  it('writes: an external member changes no record without a row rule, and never one outside it', async () => {
    const seen: Row = {};
    const expected: Row = {};
    for (const { name, model } of WRITABLE) {
      for (const who of WHO) {
        const open = await insert(name, { name: 'w', region: 'open' });
        const closed = await insert(name, { name: 'w', region: 'closed' });
        const byId = async (method: 'PATCH' | 'DELETE', id: string) => {
          const res = await as(who, method, `/data/${name}/${id}`, method === 'PATCH' ? { name: 'x' } : undefined);
          return `${res.status}${res.ok ? '' : ` ${(await json(res)).code}`}`;
        };
        seen[`${name} · ${who}`] = {
          bulkEditOpen: await bulk(who, name, open, 'update'),
          bulkEditClosed: await bulk(who, name, closed, 'update'),
          editOpen: await byId('PATCH', open),
          editClosed: await byId('PATCH', closed),
          bulkDeleteOpen: await bulk(who, name, open, 'delete'),
          deleteOpen: await byId('DELETE', open),
          deleteClosed: await byId('DELETE', closed),
        };
        // A member edits every record of a `public_read_write` object and, on the
        // other two models, the records they created; deleting follows the creator
        // on all three. A row rule gives an external member the same, on its rows.
        const edits = model === 'public_read_write';
        const missing = '404 RECORD_NOT_FOUND';
        const refused = '403 PERMISSION_DENIED';
        const reach = { external: [false, false], ruled: [true, false], member: [true, true] }[who];
        const [o, c] = reach;
        expected[`${name} · ${who}`] = {
          bulkEditOpen: o && edits ? 'written' : 'untouched',
          bulkEditClosed: c && edits ? 'written' : 'untouched',
          editOpen: o ? (edits ? '200' : refused) : missing,
          editClosed: c ? (edits ? '200' : refused) : missing,
          bulkDeleteOpen: 'untouched',
          deleteOpen: o ? refused : missing,
          deleteClosed: c ? refused : missing,
        };
      }
    }
    expect(seen).toEqual(expected);
  }, 60_000);

  it('creates: an external member still creates a record, and reaches it afterwards only by a row rule', async () => {
    const seen: Row = {};
    const expected: Row = {};
    for (const { name } of WRITABLE) {
      for (const who of [...WHO, 'author'] as const) {
        const res = await as(who, 'POST', `/data/${name}`, { name: 'made', region: 'open' });
        const made = await json(res);
        const id = String(made?.id ?? made?.record?.id);
        const [stored] = await ql.find(name, { where: { id }, context: SYS });
        const path = `/data/${name}/${id}`;
        seen[`${name} · ${who}`] = [
          res.status, stored?.created_by === people[who].id,
          (await as(who, 'GET', path)).status, (await as(who, 'PATCH', path, { name: 'x' })).status, (await as(who, 'DELETE', path)).status,
        ];
        // `created_by` names the person, and that alone opens nothing to them.
        expected[`${name} · ${who}`] = [201, true, ...(who === 'external' ? [404, 404, 404] : [200, 200, 200])];
      }
    }
    expect(seen).toEqual(expected);
  }, 60_000);

  it('a rule on the creator opens a person’s own entries and no other record', async () => {
    for (const { name } of WRITABLE) {
      const res = await as('author', 'POST', `/data/${name}`, { name: 'mine', region: 'open' });
      const id = String((await json(res)).id);
      expect(rowsOf(await json(await as('author', 'GET', `/data/${name}`))).map((r) => r.id), name).toEqual([id]);
      expect((await as('author', 'GET', `/data/${name}/${rows[name].open}`)).status, name).toBe(404);
    }
  }, 60_000);
});
