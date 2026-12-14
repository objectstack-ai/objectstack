// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #38253 — a `where` relationship path whose SECOND hop names no field answers
 * `INVALID_FIELD` / 400, naming the object it leaves and the hop, as a
 * one-hop column miss does; never the read admission's `403` naming the hop
 * resolver's synthesized alias (`account__a`).
 *
 * Measured on the stock showcase (admin), before the fix:
 *
 * ```
 * POST /analytics/query  where {"account.a.b.c.d": "z"}  -> 403 PERMISSION_DENIED  reading "account__a" is not permitted
 * POST /analytics/query  where {"account.nope": "z"}     -> 400 INVALID_FIELD naming showcase_account
 * ```
 *
 * Mechanism: the hop resolver names the object past an unknown hop after its
 * alias (`account__a`, `account__a__b`, …), and the object read admission
 * judged that synthesized name before the hop gate (#31944) could refuse the
 * hop. The harness is the plugin-wired service over an engine double whose
 * security service admits only the registered objects, as a real one does;
 * `statements` stays empty on every refusal: the body never reached the
 * engine.
 */

import { describe, it, expect, vi } from 'vitest';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { AnalyticsServicePlugin } from '../plugin.js';
import type { AnalyticsService } from '../analytics-service.js';

const ADMIN = { userId: 'u_admin', tenantId: 'org_a' } as ExecutionContext;

const OBJECTS: Record<string, Record<string, Record<string, unknown>>> = {
  inv_invoice: {
    id: { type: 'text' },
    status: { type: 'text' },
    account: { type: 'lookup', reference: 'inv_account' },
  },
  inv_account: {
    id: { type: 'text' },
    name: { type: 'text' },
    region: { type: 'text' },
    parent: { type: 'lookup', reference: 'inv_account' },
  },
};

/** A dataset over the invoice that declares the `account` relationship, as the stock showcase's do. */
const INVOICE_METRICS = {
  name: 'invoice_metrics',
  label: 'Invoice metrics',
  object: 'inv_invoice',
  include: ['account'],
  dimensions: [{ name: 'status', label: 'Status', field: 'status', type: 'string' }],
  measures: [{ name: 'invoice_count', label: 'Invoices', aggregate: 'count' }],
};

async function boot(readable: (object: string) => boolean = (object) => object in OBJECTS) {
  const statements: string[] = [];
  const admitted: string[] = [];
  const security = {
    getReadFilter: async () => undefined,
    canReadObject: (object: string) => {
      admitted.push(object);
      return readable(object);
    },
    getReadableFields: async (object: string) => Object.keys(OBJECTS[object] ?? {}),
    getQueryableFields: async (object: string) => Object.keys(OBJECTS[object] ?? {}),
  };
  const engine = {
    execute: async (sql: unknown) => {
      statements.push(String((sql as { sql?: string })?.sql ?? sql));
      return { rows: [{ 'inv_invoice.count': 1 }] };
    },
    hasObjectMiddleware: () => false,
    getObject: (name: string) => (OBJECTS[name] ? { name, fields: OBJECTS[name] } : undefined),
    resolveEffectiveDatasource: () => undefined,
  };
  const registered: Record<string, unknown> = {};
  const ctx = {
    getService: (name: string) => (name === 'security' ? security : name === 'data' ? engine : registered[name]),
    registerService: (name: string, svc: unknown) => { registered[name] = svc; },
    replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  };
  await new AnalyticsServicePlugin({
    queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }),
  }).init(ctx as never);
  const service = registered.analytics as AnalyticsService;
  const query = (where: Record<string, unknown>) =>
    service.query({ cube: 'inv_invoice', measures: ['inv_invoice.count'], where } as never, ADMIN);
  const tools = service.datasetTools({ loadDatasets: vi.fn(async () => [INVOICE_METRICS]) });
  const datasetDoors: Array<[string, (runtimeFilter: Record<string, unknown>) => Promise<unknown>]> = [
    ['/analytics/dataset/query', (runtimeFilter) =>
      service.queryDataset(INVOICE_METRICS as never, { measures: ['invoice_count'], runtimeFilter } as never, ADMIN)],
    ['MCP query_dataset', (runtimeFilter) =>
      tools.queryDataset({ datasetName: 'invoice_metrics', selection: { measures: ['invoice_count'], runtimeFilter } }, ADMIN)],
  ];
  return { query, datasetDoors, statements, admitted };
}

describe('[#38253] a where path whose second hop names no field is INVALID_FIELD / 400', () => {
  it('names the object the hop leaves and the hop, never a synthesized alias, before the engine', async () => {
    const b = await boot();
    const refusal = await b.query({ 'account.a.b.c.d': 'z' }).catch((e: unknown) => e as Error & Record<string, unknown>);
    expect(refusal).toMatchObject({ code: 'INVALID_FIELD', status: 400, field: 'a', object: 'inv_account', param: 'where' });
    expect(String((refusal as Error).message)).not.toContain('account__a');
    expect(b.admitted).not.toContain('account__a');
    expect(b.statements).toEqual([]);
  });

  it('a two-hop path whose second hop is unknown answers the same way', async () => {
    const b = await boot();
    await expect(b.query({ 'account.nope.name': 'z' })).rejects.toMatchObject({
      code: 'INVALID_FIELD', status: 400, field: 'nope', object: 'inv_account',
    });
    expect(b.statements).toEqual([]);
  });

  it('a related object the caller may not read keeps its 403, ahead of the hop refusal', async () => {
    const b = await boot((object) => object === 'inv_invoice');
    await expect(b.query({ 'account.a.b.c.d': 'z' })).rejects.toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
    expect(b.admitted).toContain('inv_account');
    expect(b.admitted).not.toContain('account__a');
    expect(b.statements).toEqual([]);
  });

  for (const index of [0, 1]) {
    it(`on a dataset door (${['/analytics/dataset/query', 'MCP query_dataset'][index]}) the undeclared path is refused 400, never the alias's 403`, async () => {
      const b = await boot();
      const [, door] = b.datasetDoors[index];
      await expect(door({ 'account.a.b.c.d': 'z' })).rejects.toMatchObject({ code: 'INVALID_FIELD', status: 400 });
      expect(b.admitted).not.toContain('account__a');
      expect(b.statements).toEqual([]);
    });
  }

  it('CONTROL: a one-hop column miss keeps its 400 naming the related object', async () => {
    const b = await boot();
    await expect(b.query({ 'account.nope': 'z' })).rejects.toMatchObject({
      code: 'INVALID_FIELD', status: 400, field: 'nope', object: 'inv_account',
    });
    expect(b.statements).toEqual([]);
  });

  it('CONTROL: a valid two-hop path answers', async () => {
    const b = await boot();
    await expect(b.query({ 'account.parent.region': 'emea' })).resolves.toBeDefined();
    expect(b.admitted).toContain('inv_account');
  });
});
