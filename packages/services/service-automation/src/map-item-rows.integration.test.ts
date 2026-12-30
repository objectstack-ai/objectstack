// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record a `map` step gives an item's flow is the row as a `get_record`
 * step of that flow is given it, on the real data engine: with no `internal`
 * field, a credential masked, and an external object's row by its mapped id.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { AutomationServicePlugin } from './plugin.js';
import type { AutomationEngine } from './engine.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYS = { isSystem: true } as const;
/** Past the range of a 32-bit whole number. */
const LARGE = 4_294_967_339;
const external = (name: string, remoteName: string) => ({
  name, label: name, datasource: 'erp',
  external: { remoteName, columnMap: { ORDER_NO: 'id', AMOUNT: 'amount' } },
  fields: { amount: { name: 'amount', label: 'Amount', type: 'number' } },
});
const HELD = {
  name: 'mir_held', label: 'Held',
  fields: {
    title: { name: 'title', label: 'Title', type: 'text' },
    hidden: { name: 'hidden', label: 'Hidden', type: 'text', internal: true },
    pass: { name: 'pass', label: 'Pass', type: 'password' },
    ref: { name: 'ref', label: 'Ref', type: 'number' },
  },
};

let kernel: ObjectKernel;
let automation: AutomationEngine;
let erp: any;
let heldId: string;
let seen: Array<{ record: any; read: any; params: any }>;

const chain = (name: string, runAs: string, nodes: any[]) => {
  const all = [{ id: 'start', type: 'start' }, ...nodes, { id: 'end', type: 'end' }];
  return {
    name, label: name, type: 'autolaunched', runAs, nodes: all.map((n) => ({ label: n.id, ...n })),
    edges: all.slice(1).map((n, i) => ({ id: `e${i}`, source: all[i]!.id, target: n.id })),
  } as never;
};

beforeAll(async () => {
  kernel = new ObjectKernel({ logger: { level: 'fatal' } } as never);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
  await kernel.bootstrap();
  const ql = kernel.getService<ObjectQL>('objectql');
  automation = kernel.getService<AutomationEngine>('automation');
  const memory = { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true };
  const main = new SqlDriver(memory);
  await main.connect();
  ql.registerDriver(main, true);
  erp = new SqlDriver({ ...memory, schemaMode: 'external' } as never);
  erp.name = 'erp';
  await erp.connect();
  ql.registerDriver(erp);
  ql.registerDatasourceDef({ name: 'erp', driver: 'sqlite', schemaMode: 'external' } as never);
  await erp.knex.raw('create table BY_TEXT (ORDER_NO text primary key, AMOUNT integer)');
  await erp.knex.raw('create table BY_NUMBER (ORDER_NO integer primary key, AMOUNT integer)');
  await erp.knex.raw("insert into BY_TEXT values ('A-1', 5)");
  await erp.knex.raw(`insert into BY_NUMBER values (41, 6), (${LARGE}, 7)`);
  for (const object of [HELD, external('mir_by_text', 'BY_TEXT'), external('mir_by_number', 'BY_NUMBER')]) {
    ql.registry.registerObject(object as never, 'mir', 'mir');
  }
  await main.syncSchema('mir_held', HELD as never);
  await ql.syncSchemas().catch(() => undefined);
  await installDefaultOrganization(ql);
  heldId = (await ql.insert('mir_held', { title: 't', hidden: 'h-1', pass: 'p-1', ref: LARGE }, { context: SYS })).id;
  automation.registerNodeExecutor({
    type: 'see',
    async execute(_node: unknown, variables: Map<string, unknown>, context: any) {
      seen.push({ record: context.record, read: variables.get('got'), params: context.params });
      return { success: true };
    },
  } as never);
}, 60_000);

afterAll(async () => {
  try { await kernel?.shutdown(); await erp?.disconnect?.(); } catch { /* best-effort teardown */ }
});

describe('the record of an item\'s flow is the row its own get_record is given', () => {
  it.each([
    ['a row with an internal field and a credential', 'mir_held', () => heldId, 't'],
    ['a row of an external object', 'mir_by_text', () => 'A-1', 5],
    ['a row of an external object, by a number', 'mir_by_number', () => 41, 6],
  ])('%s', async (_what, object, id, shows) => {
    seen = [];
    automation.registerFlow('mir_item', chain('mir_item', 'system', [
      { id: 'read', type: 'get_record', config: { objectName: object, filter: { id: { dialect: 'cel', source: 'record.id' } }, outputVariable: 'got' } },
      { id: 'see', type: 'see' },
    ]));
    automation.registerFlow('mir_batch', chain('mir_batch', 'system', [
      { id: 'each', type: 'map', config: { flowName: 'mir_item', itemObject: object, collection: [{ id: id() }] } },
    ]));
    const result = await automation.execute('mir_batch', { startedBySystem: true } as never);
    expect(result.success, result.error).toBe(true);
    expect(seen).toHaveLength(1);
    expect(seen[0]!.record).toEqual(seen[0]!.read);
    expect(Object.values(seen[0]!.record)).toContain(shows);
    expect(seen[0]!.record).not.toHaveProperty('hidden');
    expect(JSON.stringify(seen)).not.toMatch(/h-1|p-1/);
  });

  it.each([
    ['its row', 'mir_by_number', 'id', 'amount', 7],
    ['a row that names it in a number field', 'mir_held', 'ref', 'title', 't'],
  ])('an item with a large whole number hands its id on as the text the step read, which finds %s', async (_what, object, field, shows, value) => {
    seen = [];
    automation.registerFlow('mir_item', {
      ...(chain('mir_item', 'system', [
        { id: 'read', type: 'get_record', config: { objectName: object, filter: { [field]: { dialect: 'cel', source: 'vars.rid' } }, outputVariable: 'got' } },
        { id: 'see', type: 'see' },
      ]) as object),
      variables: [{ name: 'rid', type: 'text', isInput: true }],
    } as never);
    automation.registerFlow('mir_batch', chain('mir_batch', 'system', [
      { id: 'each', type: 'map', config: { flowName: 'mir_item', itemObject: 'mir_by_number', collection: [{ id: LARGE }], input: { rid: { dialect: 'cel', source: 'item.id' } } } },
    ]));
    const result = await automation.execute('mir_batch', { startedBySystem: true } as never);
    expect(result.success, result.error).toBe(true);
    expect(seen.map((s) => s.params)).toEqual([{ rid: String(LARGE) }]);
    expect(seen[0]!.record.amount).toBe(7);
    expect(seen[0]!.read?.[shows]).toBe(value);
  });
});
