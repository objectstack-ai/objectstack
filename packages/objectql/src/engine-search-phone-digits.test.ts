// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A search on a `phone` field is sent as digits only to a driver that declares
 * `supports.phoneDigitsMatch`; any other driver gets the text clauses it got
 * before. Every read verb goes through the one expander.
 */

import { describe, expect, it } from 'vitest';
import { PhoneDigits, isPhoneDigits } from '@objectstack/spec/data';
import { ObjectQL } from './engine.js';

const contact = {
  name: 'crm_contact',
  label: 'Contact',
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    name: { name: 'name', type: 'text' as const },
    phone: { name: 'phone', type: 'phone' as const },
    owner_id: { name: 'owner_id', type: 'text' as const },
    due_on: { name: 'due_on', type: 'date' as const },
    seen_at: { name: 'seen_at', type: 'datetime' as const },
    account: { name: 'account', type: 'lookup' as const, reference: 'crm_account' },
  },
  searchableFields: ['phone'],
};

const account = { name: 'crm_account', label: 'Account', fields: { name: { name: 'name', type: 'text' as const } } };

async function makeEngine(supports: Record<string, unknown>) {
  const wheres: unknown[] = [];
  const driver = {
    name: 'recording', version: '0.0.0', supports,
    async connect() {}, async disconnect() {}, async checkHealth() { return true; }, async execute() { return null; },
    async find(_object: string, ast: { where?: unknown }) { wheres.push(ast.where); return []; },
    async findOne(_object: string, ast: { where?: unknown }) { wheres.push(ast.where); return null; },
    async count(_object: string, ast: { where?: unknown }) { wheres.push(ast.where); return 0; },
    async create(_object: string, row: unknown) { return row; },
    async update(_object: string, _id: string, row: unknown) { return row; },
    async delete() { return true; },
    async bulkCreate(_object: string, rows: unknown[]) { return rows; },
    async bulkUpdate() { return []; }, async bulkDelete() {},
  };
  const engine = new ObjectQL();
  engine.registerDriver(driver as never, true);
  await engine.init();
  for (const object of [account, contact]) (engine.registry as unknown as { registerObject(object: unknown): void }).registerObject(object);
  return { engine, wheres };
}

const verbs: Array<[name: string, read: (engine: ObjectQL) => Promise<unknown>]> = [
  ['find', (engine) => engine.find('crm_contact', { search: '202-555-0133' })],
  ['findOne', (engine) => engine.findOne('crm_contact', { search: '202-555-0133' })],
  ['count', (engine) => engine.count('crm_contact', { search: '202-555-0133' })],
  ['aggregate', (engine) => engine.aggregate('crm_contact', { search: '202-555-0133', aggregations: [{ function: 'count', alias: 'n' }] })],
];

const comparandOf = (where: unknown) => (where as { $or: [{ phone: { $icontains: unknown } }] }).$or[0].phone.$icontains;

describe('search on a phone field through the engine', () => {
  it.each(verbs)('%s: digits for a driver that declares the capability', async (_name, read) => {
    const { engine, wheres } = await makeEngine({ phoneDigitsMatch: true });
    await read(engine);
    expect(wheres).toEqual([{ $or: [{ phone: { $icontains: PhoneDigits.of('2025550133') } }] }]);
    expect(isPhoneDigits(comparandOf(wheres[0]))).toBe(true);
  });

  it.each(verbs)('%s: text for a driver that does not', async (_name, read) => {
    for (const supports of [{}, { phoneDigitsMatch: false }]) {
      const { engine, wheres } = await makeEngine(supports);
      await read(engine);
      expect(wheres).toEqual([{ $or: [{ phone: { $icontains: '202-555-0133' } }] }]);
    }
  });

  // Each condition makes a walk between the expansion and the driver rebuild
  // the tree around the comparand, which is its brand and nothing else.
  const beside: Array<[name: string, where: Record<string, unknown>]> = [
    ['the current user', { owner_id: '{current_user_id}' }],
    ['a date macro', { due_on: { $gte: '{today}' } }],
    ['a date-time bound', { seen_at: { $lte: '2026-12-31' } }],
    ['a date-time range and a negation', { $not: { seen_at: { $between: ['2026-01-01', '2026-12-31'] } }, name: { $ne: 'x' } }],
    ['a condition on a related record', { account: { name: 'Acme' } }],
  ];
  const combined = beside.flatMap(([name, where]) => (['find', 'findOne', 'count', 'aggregate'] as const).map((verb) => [name, verb, where] as const));
  /** The branded comparands in a driver's `where`. */
  const branded = (node: unknown): string[] => {
    if (isPhoneDigits(node)) return [node.digits];
    return node === null || typeof node !== 'object' ? [] : Object.values(node).flatMap(branded);
  };

  it.each(combined)('beside %s, %s hands the driver the digits with their brand', async (_name, verb, where) => {
    const { engine, wheres } = await makeEngine({ phoneDigitsMatch: true, readableIdsLeaf: true });
    const query = { where, search: '202-555-0133', context: { userId: 'usr_1' } } as never;
    if (verb === 'aggregate') await engine.aggregate('crm_contact', { ...(query as object), aggregations: [{ function: 'count', alias: 'n' }] } as never);
    else await engine[verb]('crm_contact', query);
    expect(JSON.stringify(wheres)).not.toMatch(/\{(current_user_id|today)\}/);
    expect(wheres.flatMap(branded)).toEqual(['2025550133']);
  });

  // The engine re-evaluates the filter in memory over such a driver's rows, and
  // that evaluator takes text only, whatever the driver itself declares.
  it('text for a plugin driver behind the external driver floor, which answers its rows', async () => {
    const row = { id: 'c1', phone: '+1 202-555-0133' };
    const sent: unknown[] = [];
    const engine = new ObjectQL();
    engine.registerDriver({
      name: 'remote', version: '0.0.0', supports: { phoneDigitsMatch: true },
      async connect() {}, async disconnect() {}, async syncSchema() {},
      async find(_object: string, query: { where?: unknown }) { sent.push(query.where); return [{ ...row }]; },
    } as never);
    engine.registerDatasourceDef({ name: 'remote', driver: 'spike_remote', schemaMode: 'external' } as never);
    engine.registerApp({
      id: 'remote_pkg', name: 'Remote',
      objects: [{ name: 'remote_contact', datasource: 'remote', external: { remoteName: 'contacts' }, fields: { phone: { type: 'phone' } }, searchableFields: ['phone'] }],
    } as never);
    expect(await engine.find('remote_contact', { search: '202-555-0133' })).toMatchObject([row]);
    expect(await engine.count('remote_contact', { search: '202-555-0199' })).toBe(0);
    expect(sent[0]).toEqual({ $or: [{ phone: { $icontains: '202-555-0133' } }] });
  });
});
