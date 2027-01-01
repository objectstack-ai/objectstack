// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46079] The import dry run agrees with the import, row for row, when the
 * server computes a `required` field.
 *
 * `POST /data/:object/import` through the real HTTP adapter, protocol and
 * engine on SQLite. The dry run used to answer `required` for the computed
 * field on every row that the import then stored.
 *
 * Each case sends the SAME rows twice to one stack, `dryRun: true` first, and
 * pins that the two reports give each row the same verdict. The engine's own
 * cases: `packages/objectql/src/engine-validate-stored-expression-46079.test.ts`.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { RestServer } from './rest-server';

const id = { name: 'id', type: 'text', primaryKey: true };
const OBJECTS = [
  { name: 'cr_product', label: 'Product', tenancy: { enabled: false }, fields: { id, price: { name: 'price', type: 'number', label: 'Price' } } },
  {
    name: 'cr_line', label: 'Line', tenancy: { enabled: false },
    fields: {
      id,
      name: { name: 'name', type: 'text', label: 'Name' },
      q: { name: 'q', type: 'number', label: 'Quantity' },
      d: { name: 'd', type: 'number', label: 'Discount' },
      a: { name: 'a', type: 'number', label: 'Amount', required: true, expression: 'record.q * 2 - coalesce(record.d, 0)' },
    },
  },
  {
    name: 'cr_priced', label: 'Priced line', tenancy: { enabled: false },
    fields: {
      id,
      name: { name: 'name', type: 'text', label: 'Name' },
      q: { name: 'q', type: 'number', label: 'Quantity' },
      product: { name: 'product', type: 'lookup', reference: 'cr_product', label: 'Product' },
      amount: { name: 'amount', type: 'number', label: 'Amount', required: true, expression: 'record.q * record.product.price' },
    },
  },
  {
    name: 'cr_dues', label: 'Dues', tenancy: { enabled: false },
    fields: {
      id,
      name: { name: 'name', type: 'text', label: 'Name' },
      closed: { name: 'closed', type: 'boolean', label: 'Closed' },
      base: { name: 'base', type: 'number', label: 'Base', readonlyWhen: 'record.closed == true' },
      total: { name: 'total', type: 'number', label: 'Total', max: 50, expression: 'record.base' },
    },
  },
  {
    name: 'cr_case', label: 'Case', tenancy: { enabled: false },
    fields: {
      id,
      name: { name: 'name', type: 'text', label: 'Name' },
      code: { name: 'code', type: 'autonumber', format: 'C-{000}', label: 'Code' },
      title: { name: 'title', type: 'text', label: 'Title', required: true, expression: 'record.code + " " + record.name' },
    },
  },
];

/** May do everything, but may not read a line's quantity. */
const CLERK = {
  name: 'clerk', label: 'clerk',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
  fields: { 'cr_line.q': { readable: false, editable: false } },
};
const SYS = { context: { isSystem: true } } as never;

const live: ObjectQL[] = [];
afterEach(async () => {
  while (live.length) await live.pop()!.destroy().catch(() => { /* already closed */ });
});

async function boot({ secured = false } = {}) {
  const engine = new ObjectQL();
  live.push(engine);
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  await engine.init();
  for (const object of OBJECTS) engine.registry.registerObject(object as any);
  await engine.syncSchemas();
  vi.spyOn((engine as any).logger, 'warn').mockImplementation(() => undefined);
  if (secured) {
    const services: Record<string, unknown> = {
      manifest: { register: vi.fn() }, objectql: engine,
      metadata: { get: async (type: string, name: string) => (type === 'permission' ? CLERK : engine.getSchema(name)) ?? null, list: async () => [CLERK] },
    };
    const ctx = {
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
      registerService: vi.fn(),
      getService: (name: string) => {
        if (!(name in services)) throw new Error(`service not registered: ${name}`);
        return services[name];
      },
    };
    const security = new SecurityPlugin({ fallbackPermissionSet: CLERK.name } as never);
    await security.init(ctx as never);
    await security.start(ctx as never);
  }
  await engine.insert('cr_product', { id: 'p1', price: 4 }, SYS);
  await engine.insert('cr_product', { id: 'p0' }, SYS);

  const server = new HonoHttpServer(0);
  const rest = new RestServer(server as any, new ObjectStackProtocolImplementation(engine as any) as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => ({ userId: 'usr_1', tenantId: 'org_alpha', positions: [], permissions: [], posture: 'MEMBER' });
  rest.registerRoutes();
  const app = server.getRawApp();
  const post = async (object: string, body: unknown) => {
    const res: Response = await app.fetch(new Request(`http://local/api/v1/data/${object}/import`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }));
    const json: any = await res.json();
    expect(res.status, JSON.stringify(json)).toBe(200);
    return json;
  };
  const stored = (object: string) => engine.find(object, { orderBy: [{ field: 'name', order: 'asc' }], ...SYS as object }) as Promise<any[]>;
  /** The rows as a dry run, then as the import. Answers the rows' verdicts, which must be the same. */
  const bothWays = async (object: string, rows: unknown[], how: Record<string, unknown> = {}) => {
    const before = await stored(object);
    const report = (r: any) => r.results.map((x: any) => (
      { row: x.row, ok: x.ok, action: x.action, field: x.field, code: x.code, error: x.error, droppedFields: x.droppedFields }));
    const dry = await post(object, { format: 'json', rows, ...how, dryRun: true });
    expect(await stored(object)).toEqual(before);
    const real = await post(object, { format: 'json', rows, ...how });
    expect(report(dry)).toEqual(report(real));
    expect([dry.created, dry.updated, dry.errors]).toEqual([real.created, real.updated, real.errors]);
    return real.results.map((x: any) => (x.ok ? x.action : `${x.field}:${x.code}`));
  };
  return { engine, post, bothWays, stored };
}

describe('[#46079] the dry run and the import agree on a required field the server computes', () => {
  it('the card: one good row', async () => {
    const { post, stored } = await boot();
    const rows = [{ q: 5, d: 1 }];
    expect(await post('cr_line', { format: 'json', rows, dryRun: true })).toMatchObject({ ok: 1, errors: 0, created: 1 });
    expect(await stored('cr_line')).toEqual([]);
    expect(await post('cr_line', { format: 'json', rows })).toMatchObject({ ok: 1, errors: 0, created: 1 });
    expect((await stored('cr_line')).map((r) => r.a)).toEqual([9]);
  });

  it('a create file: a field left out, no value, and a value sent for the computed field', async () => {
    const { bothWays, stored } = await boot();
    expect(await bothWays('cr_line', [
      { name: '1', q: 5, d: 1 }, { name: '2', q: 5 }, { name: '3', d: 1 }, { name: '4', q: 5, a: 999 }, { name: '5', d: 1, a: 999 },
    ])).toEqual(['created', 'created', 'a:required', 'created', 'a:required']);
    expect((await stored('cr_line')).map((r) => [r.name, r.a])).toEqual([['1', 9], ['2', 10], ['4', 10]]);
  });

  it('[#46967] an input a readonlyWhen lock takes out of the row it updates', async () => {
    const { engine, bothWays, stored } = await boot();
    await engine.insert('cr_dues', [{ name: '1', closed: true, base: 10 }, { name: '2', closed: false, base: 10 }, { name: '3', closed: false, base: 10 }] as never, SYS);
    // Total may be 50 at most. Row 1 keeps its base, so its total is not over.
    expect(await bothWays('cr_dues', [{ name: '1', base: 90 }, { name: '2', base: 90 }, { name: '3', base: 40 }], { writeMode: 'update', matchFields: ['name'] }))
      .toEqual(['updated', 'total:max_value', 'updated']);
    expect((await stored('cr_dues')).map((r) => r.total)).toEqual([10, 10, 40]);
  });

  it('a file longer than one batch', async () => {
    const { bothWays } = await boot();
    const rows = Array.from({ length: 205 }, (_, n) => (n === 203 ? { name: `${n}` } : { name: `${n}`, q: n }));
    const verdicts = await bothWays('cr_line', rows);
    expect(verdicts.filter((v: string) => v === 'created')).toHaveLength(204);
    expect(verdicts[203]).toBe('a:required');
  });

  it('an update file and an upsert file', async () => {
    const { bothWays, engine, stored } = await boot();
    await engine.insert('cr_line', [{ name: '1', q: 5 }, { name: '2', q: 6 }, { name: '3', q: 7 }], SYS);
    expect(await bothWays('cr_line', [{ name: '1', d: 1 }, { name: '2', q: null }, { name: '3', a: 999 }], { writeMode: 'update', matchFields: ['name'] }))
      .toEqual(['updated', 'updated', 'updated']); // a blank cell leaves the stored quantity
    expect((await stored('cr_line')).map((r) => r.a)).toEqual([9, 12, 14]);
    expect(await bothWays('cr_line', [{ name: '1', d: 2 }, { name: '9', q: 1 }, { name: '8', d: 1 }], { writeMode: 'upsert', matchFields: ['name'] }))
      .toEqual(['updated', 'created', 'a:required']);
  });

  it('a value read from a linked record, and an update that links one without it', async () => {
    const { bothWays } = await boot();
    expect(await bothWays('cr_priced', [
      { name: '1', q: 2, product: 'p1' }, { name: '2', q: 2, product: 'p0' }, { name: '3', q: 2 },
    ])).toEqual(['created', 'amount:required', 'amount:required']);
    expect(await bothWays('cr_priced', [{ name: '1', product: 'p0' }], { writeMode: 'update', matchFields: ['name'] })).toEqual(['amount:required']);
    expect(await bothWays('cr_priced', [{ name: '1', q: 3 }], { writeMode: 'update', matchFields: ['name'] })).toEqual(['updated']);
  });

  it('a value that waits for the record number, which the dry run does not use up', async () => {
    const { bothWays, stored } = await boot();
    expect(await bothWays('cr_case', [{ name: 'a' }, { name: 'b' }])).toEqual(['created', 'created']);
    expect((await stored('cr_case')).map((r) => r.title)).toEqual(['C-001 a', 'C-002 b']);
  });

  it('a person who may not read an input can still update, and the dry run says so', async () => {
    const { bothWays, engine, stored } = await boot({ secured: true });
    await engine.insert('cr_line', [{ name: '1', q: 5 }], SYS);
    expect(await bothWays('cr_line', [{ name: '1', d: 1 }], { writeMode: 'update', matchFields: ['name'] })).toEqual(['updated']);
    expect((await stored('cr_line')).map((r) => r.a)).toEqual([9]);
  });
});
