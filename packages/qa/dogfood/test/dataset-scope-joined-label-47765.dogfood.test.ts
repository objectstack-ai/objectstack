// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47765] What `query_dataset` says its figures cover (`provenance.scope` and
 * the close of `sourceLine`), through the HTTP MCP door, for a figure split by a
 * field of a related record.
 *
 * The related object has rules of its own: a user is read by the members of
 * their organization, and the platform keeps middlewares for `sys_user`. Neither
 * leaves a record out of the sum. They can only hide whose group it is in, so
 * the split says `all_records` unless the read shows that a related record was
 * kept from the reader. `sjl_cost_center` is an app's own object with a row rule
 * and no middleware, which the native path serves itself.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema, RLS } from '@objectstack/spec/security';
import { MCPServerPlugin } from '@objectstack/mcp';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { AnalyticsServicePlugin } from '@objectstack/service-analytics';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const CLAIM = 'sjl_claim';
const CENTER = 'sjl_cost_center';
const SYS = { context: { isSystem: true } } as const;
const CAVEAT = 'only records visible to you';

const read = { allowRead: true };
/** Reads every claim, and of the cost centers those the reader created. */
const READER = PermissionSetSchema.parse({
  name: 'sjl_reader',
  label: 'Reader',
  objects: {
    [CLAIM]: { allowRead: true, viewAllRecords: true },
    [CENTER]: read,
    sys_user: read,
    sys_business_unit: read,
  },
  rowLevelSecurity: [RLS.ownerPolicy(CENTER, 'created_by')],
});
/** Reads the claims they own. */
const OWN = PermissionSetSchema.parse({
  name: 'sjl_own',
  label: 'Own claims',
  objects: { [CLAIM]: read, [CENTER]: read, sys_user: read, sys_business_unit: read },
});

const claims = (name: string, filter?: Record<string, unknown>) => ({
  name,
  label: 'Claims',
  object: CLAIM,
  include: ['owner_id', 'center'],
  ...(filter ? { filter } : {}),
  dimensions: [
    { name: 'person', label: 'Person', field: 'owner_id', type: 'string' },
    { name: 'department', label: 'Department', field: 'owner_id.primary_business_unit_id', type: 'string' },
    { name: 'region', label: 'Region', field: 'center.region', type: 'string' },
    { name: 'kind', label: 'Kind', field: 'kind', type: 'string' },
  ],
  measures: [
    { name: 'amount', label: 'Amount', aggregate: 'sum', field: 'amount' },
    { name: 'north_amount', label: 'North amount', aggregate: 'sum', field: 'amount', filter: { 'center.region': 'north' } },
  ],
});

const app = defineStack({
  manifest: { id: 'com.dogfood.scope-joined-label', namespace: 'sjl', version: '0.0.0', type: 'app', name: 'Scope of a split fixture' },
  objects: [
    ObjectSchema.create({
      name: CENTER, label: 'Cost center', pluralLabel: 'Cost centers', sharingModel: 'public_read_write',
      fields: { name: Field.text({ label: 'Name' }), region: Field.text({ label: 'Region' }) },
    }),
    ObjectSchema.create({
      name: CLAIM, label: 'Claim', pluralLabel: 'Claims', sharingModel: 'private',
      fields: {
        name: Field.text({ label: 'Name' }),
        kind: Field.text({ label: 'Kind' }),
        amount: Field.number({ label: 'Amount' }),
        center: Field.lookup(CENTER, { label: 'Cost center' }),
      },
    }),
  ],
  datasets: [
    claims('sjl_claims'),
    claims('sjl_north_claims', { 'center.region': 'north' }),
  ],
} as never);

const PATHS = {
  native: undefined,
  engine: { queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) },
};

interface Answer { rows: Array<Record<string, unknown>>; provenance: { scope: string }; sourceLine: string }

describe.each(Object.entries(PATHS))('dogfood: what a figure split by a related field covers (%s path)', (_path, options) => {
  let stack: VerifyStack;
  const token: Record<string, string> = {};

  /** One `query_dataset` call over the live MCP transport. */
  const ask = async (who: string, selection: Record<string, unknown>, datasetName = 'sjl_claims'): Promise<Answer> => {
    const res = await stack.api('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${token[who]}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'query_dataset', arguments: { datasetName, selection } } }),
    });
    const rpc = (await res.json()) as { result?: { isError?: boolean; content?: Array<{ text?: string }> } };
    const text = String(rpc.result?.content?.[0]?.text ?? '');
    expect(rpc.result?.isError, text).not.toBe(true);
    const answer = JSON.parse(text) as Answer;
    // The sentence and the value are one statement.
    expect(answer.sourceLine.includes(CAVEAT), answer.sourceLine).toBe(answer.provenance.scope === 'visible_to_you');
    return answer;
  };
  const total = (answer: Answer) => answer.rows.reduce((sum, row) => sum + Number(row.amount), 0);

  beforeAll(async () => {
    stack = await bootStack(app as never, {
      security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, READER, OWN], fallbackPermissionSet: OWN.name }),
      extraPlugins: [new MCPServerPlugin()],
      ...(options ? { analytics: new AnalyticsServicePlugin(options as never) } : {}),
    } as never);
    token.admin = await stack.signIn();
    token.reader = await stack.signUp('sjl-reader@verify.test');
    token.own = await stack.signUp('sjl-own@verify.test');
    const ql = await stack.kernel.getServiceAsync<any>('objectql');
    const add = async (object: string, record: Record<string, unknown>) => (await ql.insert(object, record, SYS)).id as string;
    const uid = async (email: string) => (await ql.findOne('sys_user', { where: { email }, ...SYS })).id as string;
    const [admin, reader, own] = [await uid('admin@objectos.ai'), await uid('sjl-reader@verify.test'), await uid('sjl-own@verify.test')];
    await add('sys_user_permission_set', { user_id: reader, permission_set: READER.name });
    const sales = await add('sys_business_unit', { name: 'Sales', code: 'SALES', kind: 'department' });
    const support = await add('sys_business_unit', { name: 'Support', code: 'SUPPORT', kind: 'department' });
    await ql.update('sys_user', { id: admin, primary_business_unit_id: sales }, SYS);
    await ql.update('sys_user', { id: reader, primary_business_unit_id: support }, SYS);
    // Of no organization, so only the administrator reads this user.
    const stranger = await add('sys_user', { name: 'Stranger', email: 'sjl-stranger@verify.test', primary_business_unit_id: sales });
    const mine = await add(CENTER, { name: 'Mine', region: 'north', created_by: reader });
    const theirs = await add(CENTER, { name: 'Theirs', region: 'south', created_by: admin });
    await add(CLAIM, { name: 'c1', kind: 'known', amount: 1, owner_id: admin, center: mine });
    await add(CLAIM, { name: 'c2', kind: 'known', amount: 2, owner_id: reader, center: mine });
    await add(CLAIM, { name: 'c3', kind: 'known', amount: 4, owner_id: own, center: mine });
    await add(CLAIM, { name: 'c4', kind: 'stranger', amount: 8, owner_id: stranger, center: theirs });
  }, 120_000);

  afterAll(async () => {
    await stack?.stop();
  });

  const known = { runtimeFilter: { kind: 'known' } };

  it('reads every claim and every related record: the split is a complete answer', async () => {
    for (const who of ['admin', 'reader']) {
      for (const dimension of ['person', 'department', 'region']) {
        const answer = await ask(who, { measures: ['amount'], dimensions: [dimension], ...known });
        expect([who, dimension, answer.provenance.scope, total(answer)]).toEqual([who, dimension, 'all_records', 7]);
      }
    }
    const all = await ask('admin', { measures: ['amount'], dimensions: ['department'] });
    expect([all.provenance.scope, total(all)]).toEqual(['all_records', 15]);
  });

  it('reads every claim but not every related record: the hidden ones share a group, and the answer says so', async () => {
    for (const dimension of ['department', 'region']) {
      const answer = await ask('reader', { measures: ['amount'], dimensions: [dimension] });
      // Nothing is left out of the sum.
      expect([dimension, total(answer)]).toEqual([dimension, 15]);
      expect(answer.rows.find((row) => row[dimension] === '(restricted)')).toMatchObject({ amount: 8 });
      expect(answer.provenance.scope, dimension).toBe('visible_to_you');
    }
  });

  it('a page that leaves the hidden group out does not claim the whole', async () => {
    const page = { measures: ['amount'], dimensions: ['region'], order: { amount: 'asc' }, limit: 1 };
    const cut = await ask('reader', page);
    expect(cut.rows).toEqual([expect.objectContaining({ region: 'north', amount: 7 })]);
    expect(cut.provenance.scope).toBe('visible_to_you');
  });

  it('reads some of the claims: partial, however the figure is split', async () => {
    for (const dimensions of [[], ['person'], ['department'], ['region']]) {
      const answer = await ask('own', { measures: ['amount'], dimensions });
      expect(answer.provenance.scope, dimensions.join()).toBe('visible_to_you');
    }
  });

  it('a condition on the related record can leave claims out, so it stays partial', async () => {
    const byPerson = { measures: ['amount'], dimensions: ['person'] };
    // By a filter of the question, by the dataset's own, and by a measure's own.
    const asked = await ask('reader', { ...byPerson, runtimeFilter: { region: 'north' } });
    const declared = await ask('reader', byPerson, 'sjl_north_claims');
    const measured = await ask('reader', { measures: ['north_amount'], dimensions: ['region'], ...known });
    expect([asked, declared, measured].map((answer) => answer.provenance.scope)).toEqual(Array(3).fill('visible_to_you'));
    // CONTROL: nobody keeps a cost center from the administrator.
    expect((await ask('admin', byPerson, 'sjl_north_claims')).provenance.scope).toBe('all_records');
  });
});
