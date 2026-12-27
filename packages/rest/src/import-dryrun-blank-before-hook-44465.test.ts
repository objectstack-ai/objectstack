// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44465] The dry run and a blank an app's `before` hook fills.
 *
 * The write runs its `before` hooks and then validates; the dry run runs no
 * hook, so a blank the hook fills used to be reported as a refusal of a row the
 * import then saved. Where an app-authored hook would run for the write, a
 * blank finding is now a warning on an accepted row. Every case runs the dry
 * run and the import against one live engine, through the import door.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';

const OBJECT = 'stock_line';

const STOCK_LINE = {
  name: OBJECT, label: 'Stock line', systemFields: false,
  fields: {
    id: { name: 'id', type: 'text' as const, primaryKey: true },
    item: { name: 'item', type: 'text' as const, label: 'Item' },
    location: { name: 'location', type: 'text' as const, label: 'Location', required: true },
    quantity: {
      name: 'quantity', type: 'number' as const, label: 'Quantity',
      unitConfig: { unitMode: 'record', unitField: 'unit' },
    },
    unit: { name: 'unit', type: 'text' as const, label: 'Unit', unitConfig: { unitMode: 'code' } },
  },
};

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

function makeRes() {
  const res: any = {
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

/** Boots an engine with the object and the given app hooks, and answers its import door. */
async function boot(hooks: any[] = [], execCtx: Record<string, unknown> = { userId: 'test-user' }) {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(new SqlDriver({
    client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
  }), true);
  await engine.init();
  engine.registry.registerObject(STOCK_LINE as any);
  await engine.syncSchemas();
  if (hooks.length > 0) engine.bindHooks(hooks, { packageId: 'com.example.stock' });

  const noop = () => {};
  const http = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const protocol = new ObjectStackProtocolImplementation(engine as any);
  const rest = new RestServer(http as any, protocol as any, { api: { requireAuth: false } } as any);
  (rest as any).resolveExecCtx = async () => execCtx;
  rest.registerRoutes();
  const route: any = rest.getRoutes().find(
    (r: any) => r.method === 'POST' && r.path === '/api/v1/data/:object/import',
  );
  const send = async (rows: any[], extra: Record<string, unknown> = {}) => {
    const res = makeRes();
    await route.handler({ params: { object: OBJECT }, body: { format: 'json', rows, ...extra } } as any, res);
    return res._json;
  };
  return {
    engine,
    dry: (rows: any[], extra: Record<string, unknown> = {}) => send(rows, { dryRun: true, ...extra }),
    real: send,
    stored: () => engine.find(OBJECT, { orderBy: [{ field: 'item', order: 'asc' }], context: { isSystem: true } }),
  };
}

/** The hook of the card: it fills what the row leaves blank, and counts its runs. */
const filler = (over: Record<string, unknown> = {}) => {
  const calls: string[] = [];
  return {
    calls,
    hook: {
      name: 'fill_defaults', object: OBJECT, events: ['beforeInsert'],
      handler: async (ctx: any) => {
        calls.push(ctx.event);
        const data = ctx.input.data;
        if (!data.unit) data.unit = 'KGM';
        if (!data.location) data.location = 'MAIN';
      },
      ...over,
    },
  };
};

describe('import dry run and a blank a before hook fills (#44465)', () => {
  const rows = [
    { item: 'a', location: 'L1', quantity: 5, unit: 'H87' },
    { item: 'b', location: 'L1', quantity: 5 },
    { item: 'c', quantity: 5, unit: 'H87' },
  ];
  const codes = (report: any) => report.results.map((r: any) => ({
    row: r.row, ok: r.ok, ...(r.code ? { refused: r.code } : {}),
    ...(r.warnings ? { warned: r.warnings.map((w: any) => [w.field, w.code]) } : {}),
  }));

  it('offers every row the import stores, names each blank, and runs no hook and writes nothing', async () => {
    const { hook, calls } = filler();
    const door = await boot([hook]);

    const dry = await door.dry(rows);
    expect(dry).toMatchObject({ dryRun: true, total: 3, ok: 3, errors: 0, created: 3 });
    expect(codes(dry)).toEqual([
      { row: 1, ok: true },
      { row: 2, ok: true, warned: [['unit', 'ERR_UNIT_CODE_REQUIRED']] },
      { row: 3, ok: true, warned: [['location', 'required']] },
    ]);
    expect(calls).toEqual([]);
    expect(await door.stored()).toEqual([]);

    const real = await door.real(rows);
    expect(real).toMatchObject({ ok: 3, errors: 0, created: 3 });
    expect(calls).toHaveLength(3);
    expect((await door.stored()).map((r: any) => [r.item, r.location, r.unit])).toEqual([
      ['a', 'L1', 'H87'], ['b', 'L1', 'KGM'], ['c', 'MAIN', 'H87'],
    ]);
  });

  it('without such a hook, reports the blank as the import refuses it', async () => {
    const door = await boot();
    const dry = await door.dry(rows);
    const real = await door.real(rows);
    const refusals = [
      { row: 1, ok: true },
      { row: 2, ok: false, refused: 'ERR_UNIT_CODE_REQUIRED' },
      { row: 3, ok: false, refused: 'required' },
    ];
    expect(codes(dry)).toEqual(refusals);
    expect(real).toMatchObject({ ok: 1, errors: 2 });
    expect(dry).toMatchObject({ ok: 1, errors: 2 });
  });

  it('refuses a wrong unit beside such a hook, as the import does', async () => {
    const { hook } = filler();
    const door = await boot([hook]);
    const wrong = [{ item: 'a', location: 'L1', quantity: 5, unit: 'KILO' }];
    for (const report of [await door.dry(wrong), await door.real(wrong)]) {
      expect(codes(report)).toEqual([{ row: 1, ok: false, refused: 'ERR_UNIT_CODE_UNKNOWN' }]);
    }
  });

  it('with automations off, no hook runs on the import and the blank is refused on both', async () => {
    const { hook, calls } = filler();
    const door = await boot([hook], { isSystem: true });
    for (const report of [await door.dry(rows, { runAutomations: false }), await door.real(rows, { runAutomations: false })]) {
      expect(report).toMatchObject({ ok: 1, errors: 2 });
    }
    expect(calls).toEqual([]);
  });

  it('an update counts the hook of the update, not of the create', async () => {
    const { hook } = filler({ events: ['beforeUpdate'] });
    const door = await boot([hook]);
    const created = await door.real([{ item: 'a', location: 'L1' }]);
    expect(created).toMatchObject({ ok: 1 });
    const patch = [{ item: 'a', quantity: 6 }];
    const update = { writeMode: 'update', matchFields: ['item'] };
    const dry = await door.dry(patch, update);
    expect(codes(dry)).toEqual([{ row: 1, ok: true, warned: [['unit', 'ERR_UNIT_CODE_REQUIRED']] }]);
    expect(await door.real(patch, update)).toMatchObject({ ok: 1, updated: 1 });
    expect(codes(await door.dry([rows[1]]))).toEqual([{ row: 1, ok: false, refused: 'ERR_UNIT_CODE_REQUIRED' }]);
  });

  it.each([
    ['beforeUpdate', { ok: true, warned: [['unit', 'ERR_UNIT_CODE_REQUIRED']] }, { ok: false, refused: 'ERR_UNIT_CODE_REQUIRED' }],
    ['beforeInsert', { ok: false, refused: 'ERR_UNIT_CODE_REQUIRED' }, { ok: true, warned: [['unit', 'ERR_UNIT_CODE_REQUIRED']] }],
  ])('one upsert file with a %s hook: the matched row and the new one are judged each by its own write', async (event, matched, fresh) => {
    const { hook } = filler({ events: [event] });
    const door = await boot([hook]);
    // Stored by the system, with no quantity, so the row's unit is still blank.
    await door.engine.insert(OBJECT, { item: 'a', location: 'L1' }, { context: { isSystem: true, skipAutomations: true } });
    const file = [{ item: 'a', location: 'L1', quantity: 6 }, { item: 'new', location: 'L1', quantity: 6 }];
    const upsert = { writeMode: 'upsert', matchFields: ['item'] };
    expect(codes(await door.dry(file, upsert))).toEqual([{ row: 1, ...matched }, { row: 2, ...fresh }]);
    const real = await door.real(file, upsert);
    expect(real.results.map((r: any) => r.ok)).toEqual([matched.ok, fresh.ok]);
  });
});
