// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#48227] A dataset split by a lookup, read by somebody who may not read the
// records it points at: real SecurityPlugin, real engine, SQLite, over the REST
// door and over `query_dataset` on the live `/mcp` transport.
//
// THE DEFECT, measured here before the fix: the field declares
// `referenceNameVisible`, `$expand` names the record, and the split answered its
// bare id.
//
// WHAT IS PINNED:
//   1. a declared field answers the name `$expand` answers, the `Record #<id>`
//      floor of a name column kept from the reader included, for a record hidden
//      by a row rule and for an object the reader may not read at all;
//   2. an undeclared field answers `(restricted)`, a row per record also with
//      `compareTo`, in its rows and its totals; the id is beside the row, in
//      `drillRawRows`, over both doors, and each row drills to its own records;
//   3. SECURITY: sorting, taking the first N and filtering by an undeclared
//      dimension say nothing of the hidden names, which sort the other way
//      round from the ids;
//   4. whoever may read the records reads the names, as before.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MCPServerPlugin } from '@objectstack/mcp';
import { defineStack } from '@objectstack/spec';
import { Field, ObjectSchema } from '@objectstack/spec/data';
import { PermissionSetSchema, RLS } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';

const SYS = { context: { isSystem: true } } as const;
const MEMBER = 'rnv-member@verify.test';
const RESTRICTED = '(restricted)';

const named = (name: string, label: string, fields: Record<string, unknown> = {}) => ObjectSchema.create({
  name, label, pluralLabel: label, sharingModel: 'public_read_write',
  fields: { name: Field.text({ label: 'Name', required: true }), ...fields },
} as never);

/** The same target twice: once by a field that declares its name visible, once by one that does not. */
const pair = (key: string, target: string) => ({
  [key]: Field.lookup(target, { label: key }),
  [`${key}_shown`]: Field.lookup(target, { label: `${key} shown`, referenceNameVisible: true }),
});
const lookup = (name: string, field = name) => ({ name, label: name, field, type: 'lookup' });

const app = defineStack({
  manifest: { id: 'com.dogfood.reference-name-visible', namespace: 'rnv', version: '0.0.0', type: 'app', name: 'Reference name visible' },
  objects: [
    named('rnv_worker', 'Worker', { hidden: Field.boolean({ label: 'Hidden' }) }),
    named('rnv_vault', 'Vault'),
    named('rnv_client', 'Client', { hidden: Field.boolean({ label: 'Hidden' }) }),
    named('rnv_cost', 'Cost', {
      amount: Field.number({ label: 'Amount' }),
      spent_on: Field.date({ label: 'Spent on' }),
      sealed: Field.lookup('rnv_worker', { label: 'sealed', referenceNameVisible: true }),
      ...pair('worker', 'rnv_worker'), ...pair('vault', 'rnv_vault'), ...pair('client', 'rnv_client'),
    }),
    named('rnv_line', 'Line', { amount: Field.number({ label: 'Amount' }), cost: Field.lookup('rnv_cost', { label: 'Cost' }) }),
  ],
  datasets: [
    {
      name: 'rnv_costs', label: 'Costs', object: 'rnv_cost', include: ['worker'],
      dimensions: ['worker', 'worker_shown', 'vault', 'vault_shown', 'client', 'client_shown', 'sealed'].map((name) => lookup(name)).concat({ name: 'spent_on', label: 'Spent on', field: 'spent_on', type: 'date' }),
      measures: [{ name: 'total', label: 'Total', aggregate: 'sum', field: 'amount' }],
    },
    {
      name: 'rnv_lines', label: 'Lines', object: 'rnv_line', include: ['cost'],
      dimensions: [lookup('worker', 'cost.worker'), lookup('worker_shown', 'cost.worker_shown')],
      measures: [{ name: 'total', label: 'Total', aggregate: 'sum', field: 'amount' }],
    },
  ],
} as never);

/** Reads all but vaults; hidden workers and clients are out of sight of all but whoever created them, and so are a client's name and a cost's `sealed`. */
const memberSet = PermissionSetSchema.parse({
  name: 'rnv_member',
  label: 'Reference name visible: a member',
  objects: Object.fromEntries(['rnv_worker', 'rnv_client', 'rnv_cost', 'rnv_line']
    .map((object) => [object, { allowRead: true, allowCreate: false, allowEdit: false, allowDelete: false }])),
  fields: { 'rnv_client.name': { readable: false, editable: false }, 'rnv_cost.sealed': { readable: false, editable: false } },
  rowLevelSecurity: ['rnv_worker', 'rnv_client'].map((object) => (
    { name: `${object}_hidden`, object, operation: 'select', using: 'record.hidden != true' })).concat(RLS.ownerPolicy('rnv_worker', 'created_by') as never),
});

describe('[#48227] a dataset split by a lookup to records the caller may not read', () => {
  let stack: VerifyStack;
  let admin: string;
  let member: string;

  type Answer = { rows: Array<Record<string, unknown>>; drillRawRows?: Array<Record<string, unknown>>; totals?: Array<{ rows: Array<Record<string, unknown>> }> };
  type Selection = Record<string, unknown> & { dimensions: string[] };
  /** The answer over REST, and that `query_dataset` gives the same rows. */
  const split = async (token: string, selection: Selection, dataset = 'rnv_costs'): Promise<Answer> => {
    const sent = { measures: ['total'], ...selection };
    const res = await stack.apiAs(token, 'POST', '/analytics/dataset/query', { datasetName: dataset, selection: sent });
    const text = await res.text();
    expect(res.status, text).toBe(200);
    const answer = JSON.parse(text) as Answer;
    const mcp = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'query_dataset', arguments: { datasetName: dataset, selection: sent } } }),
    });
    const rpc = await mcp.json() as { result?: { isError?: boolean; content?: Array<{ text: string }> } };
    const said = String(rpc.result?.content?.[0]?.text ?? JSON.stringify(rpc));
    expect(rpc.result?.isError, said).not.toBe(true);
    const told = JSON.parse(said) as Answer;
    expect(told.rows).toEqual(answer.rows);
    expect(told.drillRawRows).toEqual(answer.drillRawRows);
    return answer;
  };
  const cells = (answer: Answer, dimension: string) => answer.rows.map((row) => [row[dimension], row.total]);

  beforeAll(async () => {
    stack = await bootStack(app as never, {
      security: new SecurityPlugin({
        defaultPermissionSets: [...securityDefaultPermissionSets, memberSet],
        fallbackPermissionSet: memberSet.name,
      }),
      extraPlugins: [new MCPServerPlugin()],
    } as never);
    admin = await stack.signIn();
    member = await stack.signUp(MEMBER);

    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    const put = (object: string, row: Record<string, unknown>) => ql.insert(object, row, SYS);
    const created_by = String((await ql.findOne('sys_user', { where: { email: 'admin@objectos.ai' }, ...SYS })).id);
    // The hidden names sort the other way round from the ids.
    await put('rnv_worker', { id: 'w1', name: 'Zoe', hidden: true, created_by });
    await put('rnv_worker', { id: 'w2', name: 'Mia', hidden: true, created_by });
    await put('rnv_worker', { id: 'w3', name: 'Ana', hidden: true, created_by });
    await put('rnv_worker', { id: 'w4', name: 'Open', hidden: false, created_by });
    await put('rnv_vault', { id: 'v1', name: 'Gold' });
    await put('rnv_client', { id: 'c1', name: 'Secret client', hidden: true });
    for (const [worker, amount] of [['w1', 10], ['w2', 20], ['w3', 30], ['w4', 40], ['w1', 5]] as const) {
      const cost = await put('rnv_cost', {
        name: `${worker} ${amount}`, amount, worker, worker_shown: worker,
        sealed: worker, vault: 'v1', vault_shown: 'v1', client: 'c1', client_shown: 'c1',
      });
      await put('rnv_line', { name: 'line', amount, cost: cost.id });
    }
  }, 120_000);

  afterAll(async () => { await stack?.stop(); });

  it('a declared field answers the name `$expand` answers, and keeps the id for a drill', async () => {
    const read = await (await stack.apiAs(member, 'GET', '/data/rnv_cost?expand=worker_shown&limit=50')).json() as { records: Array<Record<string, any>> };
    const expanded = new Map(read.records.map((r) => [r.worker_shown.id as string, r.worker_shown]));
    expect(expanded.get('w1')).toEqual({ id: 'w1', name: 'Zoe', readRefused: true });

    const answer = await split(member, { dimensions: ['worker_shown'], order: { total: 'asc' } });
    expect(cells(answer, 'worker_shown')).toEqual([['Zoe', 15], ['Mia', 20], ['Ana', 30], ['Open', 40]]);
    expect(answer.drillRawRows?.map((r) => r.worker_shown)).toEqual(['w1', 'w2', 'w3', 'w4']);
  });

  it('its totals take the same names', async () => {
    const answer = await split(member, { dimensions: ['worker_shown', 'vault_shown'], order: { total: 'asc' }, totals: { groupings: [['worker_shown']] } });
    expect(answer.totals?.[0].rows.map((r) => [r.worker_shown, r.total]).sort()).toEqual([['Ana', 30], ['Mia', 20], ['Open', 40], ['Zoe', 15]]);
  });

  it('a field that declares nothing answers `(restricted)`, a row per record, and the names are nowhere', async () => {
    const answer = await split(member, { dimensions: ['worker'], order: { total: 'asc' }, totals: { groupings: [['worker']] } });
    expect(cells(answer, 'worker')).toEqual([[RESTRICTED, 15], [RESTRICTED, 20], [RESTRICTED, 30], ['Open', 40]]);
    expect(answer.totals?.[0].rows.map((r) => r.worker).sort()).toEqual([RESTRICTED, RESTRICTED, RESTRICTED, 'Open']);
    expect(JSON.stringify(answer)).not.toMatch(/Zoe|Mia|Ana/);
  });

  it('two restricted records stay two rows under `compareTo`, no amount moves between them, and each drills to its own records', async () => {
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    const dated: string[] = [];
    for (const [worker, amount, spent_on] of [['w1', 7, '2026-02-10'], ['w2', 8, '2026-02-11'], ['w1', 1, '2026-01-10'], ['w3', 3, '2026-01-11']] as const) {
      dated.push((await ql.insert('rnv_cost', { name: 'dated', amount, spent_on, worker }, SYS)).id);
    }
    const answer = await split(member, {
      dimensions: ['worker'], order: { worker: 'asc' },
      timeDimensions: [{ dimension: 'spent_on', dateRange: ['2026-02-01', '2026-02-28'] }],
      compareTo: { kind: 'previousPeriod', dimension: 'spent_on' },
    });
    expect(answer.rows.map((r) => r.worker)).toEqual([RESTRICTED, RESTRICTED, RESTRICTED]);
    const ids = answer.drillRawRows!.map((r) => r.worker);
    expect(answer.rows.map((r, i) => [ids[i], r.total, r.total__compare])).toEqual([['w1', 7, 1], ['w2', 8, 0], ['w3', 0, 3]]);
    for (const [i, id] of ids.entries()) {
      const drilled = await (await stack.apiAs(member, 'GET', `/data/rnv_cost?worker=${id}&name=dated`)).json() as { records: Array<Record<string, any>> };
      expect(drilled.records.map((r) => r.amount).sort()).toEqual([[1, 7], [8], [3]][i]);
    }
    for (const id of dated) await ql.delete('rnv_cost', { where: { id }, ...SYS });
  });

  it('an object the caller may not read at all is answered the same two ways', async () => {
    expect((await stack.apiAs(member, 'GET', '/data/rnv_vault')).status).toBe(403);
    // Sorted by it too: the sort reads the names first.
    for (const order of [undefined, { vault_shown: 'asc' }]) {
      expect(cells(await split(member, { dimensions: ['vault_shown'], order }), 'vault_shown')).toEqual([['Gold', 105]]);
    }
    for (const order of [undefined, { vault: 'asc' }]) {
      expect(cells(await split(member, { dimensions: ['vault'], order }), 'vault')).toEqual([[RESTRICTED, 105]]);
    }
  });

  it('SECURITY: a name column kept from the caller is not served by the declaration', async () => {
    expect(cells(await split(member, { dimensions: ['client_shown'] }), 'client_shown')).toEqual([['Record #c1', 105]]);
    expect(cells(await split(member, { dimensions: ['client'] }), 'client')).toEqual([[RESTRICTED, 105]]);
  });

  it('SECURITY: a split by a field the caller may not read is refused, whatever it declares', async () => {
    const res = await stack.apiAs(member, 'POST', '/analytics/dataset/query', {
      datasetName: 'rnv_costs', selection: { dimensions: ['sealed'], measures: ['total'] },
    });
    expect(res.status).toBe(403);
    expect(await res.text()).not.toMatch(/Zoe|Mia|Ana/);
  });

  it('a field reached through a relationship is judged by its own declaration', async () => {
    const shown = await split(member, { dimensions: ['worker_shown'], order: { worker_shown: 'asc' } }, 'rnv_lines');
    expect(cells(shown, 'worker_shown')).toEqual([['Ana', 30], ['Mia', 20], ['Open', 40], ['Zoe', 15]]);
    const hidden = await split(member, { dimensions: ['worker'], order: { total: 'asc' } }, 'rnv_lines');
    expect(cells(hidden, 'worker')).toEqual([[RESTRICTED, 15], [RESTRICTED, 20], [RESTRICTED, 30], ['Open', 40]]);
  });

  it('a declared field sorts, and takes the first N, by the names it shows', async () => {
    const asc = await split(member, { dimensions: ['worker_shown'], order: { worker_shown: 'asc' } });
    expect(asc.rows.map((r) => r.worker_shown)).toEqual(['Ana', 'Mia', 'Open', 'Zoe']);
    const first = await split(member, { dimensions: ['worker_shown'], order: { worker_shown: 'asc' }, limit: 1 });
    expect(cells(first, 'worker_shown')).toEqual([['Ana', 30]]);
  });

  it('SECURITY: an undeclared one never sorts, or takes the first N, by the names it withholds', async () => {
    const ids = async (selection: Record<string, unknown>) =>
      (await split(member, { dimensions: ['worker'], ...selection })).drillRawRows?.map((r) => r.worker);
    // Among the restricted rows the order is that of the ids, w1 to w3; by name it is w3 to w1.
    expect(await ids({ order: { worker: 'asc' } })).toEqual(['w1', 'w2', 'w3', 'w4']);
    expect(await ids({ order: { worker: 'desc' } })).toEqual(['w4', 'w3', 'w2', 'w1']);
    expect(await ids({ order: { worker: 'asc' }, limit: 1 })).toEqual(['w1']);
    // A second key somebody asks for goes before the id.
    expect(await ids({ order: { worker: 'asc', total: 'desc' } })).toEqual(['w3', 'w2', 'w1', 'w4']);
    expect(await ids({ order: { worker: 'asc' }, limit: 1, offset: 1 })).toEqual(['w2']);
    expect(await ids({ limit: 1 })).toEqual(['w1']);
  });

  it('SECURITY: a filter by an undeclared dimension finds nothing by a withheld name', async () => {
    const totals = async (token: string, runtimeFilter: unknown) =>
      cells(await split(token, { dimensions: ['worker'], runtimeFilter }), 'worker');
    expect(await totals(member, { worker: 'w3' })).toEqual([[RESTRICTED, 30]]);
    expect(await totals(member, { worker: 'Ana' })).toEqual([]);
    expect(await totals(member, { worker: { name: 'Ana' } })).toEqual([]);
    expect(await totals(member, { worker: { name: { $startsWith: 'O' } } })).toEqual([['Open', 40]]);
    expect(await totals(admin, { worker: { name: 'Ana' } })).toEqual([['Ana', 30]]);
  });

  it('CONTROL: whoever may read the records reads the names', async () => {
    for (const dimension of ['worker', 'worker_shown']) {
      const answer = await split(admin, { dimensions: [dimension], order: { [dimension]: 'asc' } });
      expect(answer.rows.map((r) => r[dimension])).toEqual(['Ana', 'Mia', 'Open', 'Zoe']);
    }
  });

  it('a field whose record is gone answers what `$expand` answers, the id, where it is declared, and `(restricted)` where not', async () => {
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    await ql.execute("delete from rnv_worker where id = 'w2'", { object: 'rnv_worker' });
    const read = await (await stack.apiAs(member, 'GET', '/data/rnv_cost?expand=worker_shown&limit=50')).json() as { records: Array<Record<string, any>> };
    expect(read.records.map((r) => r.worker_shown)).toContain('w2');
    const answer = await split(member, { dimensions: ['worker_shown'], order: { total: 'asc' } });
    expect(answer.rows.map((r) => r.worker_shown)).toEqual(['Zoe', 'w2', 'Ana', 'Open']);
    const undeclared = await split(member, { dimensions: ['worker'], order: { total: 'asc' } });
    expect(undeclared.rows.map((r) => r.worker)).toEqual([RESTRICTED, RESTRICTED, RESTRICTED, 'Open']);
  });
});
