// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42729] An update or delete of the cross-object `POST {basePath}/batch`
 * may carry `expectedVersion`, the single-record door's optimistic lock. A
 * stale one refuses the whole batch with `409 CONCURRENT_UPDATE` (the
 * protocol's own check and the error door's own body: `currentVersion`,
 * `currentRecord`) naming the op (`failedOperation`), and nothing in the batch
 * is written. Before, the key had no slot and a stale save of a form with
 * child rows answered 200 and replaced the newer record.
 *
 * Real engine (`ObjectQL`), real protocol, real `RestServer` route, over a
 * SQLite driver that rolls back, so "nothing landed" is read from the table.
 * The parent and the child row are each pinned as the stale op, each placed
 * AFTER a fresh write in the same batch, so the refusal must undo that write.
 * Every token is judged before the first op runs, so a line write that moves
 * its header's version through the roll-up is the batch's own write and never
 * a conflict for the header written after it (the order a closing header save
 * takes).
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const INVOICE = {
  name: 'ev_invoice', label: 'Invoice',
  fields: {
    memo: { name: 'memo', type: 'text' as const },
    // A roll-up of the lines: a line write recomputes it, which moves the
    // invoice's own `updated_at` inside the batch.
    quantity_sum: { name: 'quantity_sum', type: 'summary' as const, summaryOperations: { object: 'ev_line', function: 'sum', field: 'quantity' } },
  },
};
const LINE = {
  name: 'ev_line', label: 'Line',
  fields: {
    invoice: { name: 'invoice', type: 'lookup' as const, reference: 'ev_invoice' },
    quantity: { name: 'quantity', type: 'number' as const },
  },
};

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
  while (liveEngines.length) {
    try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
  }
});

function createMockServer() {
  const noop = () => {};
  return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

function makeRes() {
  const res: any = {
    write: () => true, end: () => {},
    header: () => res,
    status: (code: number) => { res._status = code; return res; },
    json: (body: any) => { res._json = body; return res; },
  };
  return res;
}

/** The driver stamps `updated_at` to the millisecond: let the clock move. */
const tick = () => new Promise((r) => setTimeout(r, 5));

async function boot(opts: { withoutVersionCheck?: boolean; declaredDefault?: boolean } = {}) {
  const engine = new ObjectQL();
  liveEngines.push(engine);
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
  if (opts.declaredDefault) {
    // [#47276] The project declares where its objects are; the primary holds none of them.
    const home = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    Object.defineProperty(home, 'name', { value: 'home' });
    engine.registerDriver(home);
    engine.setDatasourceMapping([{ default: true, datasource: 'home' }]);
  }
  await engine.init();
  engine.registry.registerObject(INVOICE as any);
  engine.registry.registerObject(LINE as any);
  await engine.syncSchemas();
  await installDefaultOrganization(engine as any);

  const protocol = new ObjectStackProtocolImplementation(engine as any);
  // A protocol that predates the member (RestProtocol declares it optional).
  if (opts.withoutVersionCheck) (protocol as any).assertRecordVersion = undefined;
  const rest = new RestServer(
    createMockServer() as any, protocol as any, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined,
    (async () => engine) as any,
  );
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/batch');
  expect(route, 'POST /api/v1/batch').toBeDefined();
  const batch = async (operations: unknown[]) => {
    const res = makeRes();
    await route!.handler({ method: 'POST', params: {}, query: {}, headers: {}, body: { operations } } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };
  const read = async (object: string, id: string) => (await engine.findOne(object, { where: { id } })) as any;
  /** The single-record door (`PATCH` / `DELETE /data/:object/:id`) with `If-Match`. */
  const single = async (method: 'PATCH' | 'DELETE', object: string, id: string, ifMatch: string, body?: unknown) => {
    const r = rest.getRoutes().find((x: any) => x.method === method && x.path === '/api/v1/data/:object/:id');
    expect(r, `${method} /api/v1/data/:object/:id`).toBeDefined();
    const res = makeRes();
    await r!.handler({ method, params: { object, id }, query: {}, headers: { 'if-match': ifMatch }, body } as any, res);
    return { status: res._status ?? 200, body: res._json };
  };

  // The record as both sessions first read it.
  const invoice: any = await engine.insert('ev_invoice', { id: 'inv-1', memo: 'first' });
  const line: any = await engine.insert('ev_line', { id: 'line-1', invoice: 'inv-1', quantity: 1 });
  await tick();
  const asRead = { invoice: await read('ev_invoice', invoice.id), line: await read('ev_line', line.id) };
  expect(typeof asRead.invoice.updated_at).toBe('string');
  expect(typeof asRead.line.updated_at).toBe('string');
  return { engine, batch, single, read, asRead };
}

describe('[#42729] a stale version on a cross-object batch op refuses the whole batch', () => {
  it('the parent is stale: 409 CONCURRENT_UPDATE naming op 1 and the current version, and the fresh line write before it is undone', async () => {
    const ctx = await boot();
    // Session A saves the invoice.
    await ctx.engine.update('ev_invoice', { id: 'inv-1', memo: 'from A' });
    const afterA = await ctx.read('ev_invoice', 'inv-1');
    expect(afterA.updated_at).not.toBe(ctx.asRead.invoice.updated_at);
    await tick();

    // Session B still holds the first read.
    const answer = await ctx.batch([
      { object: 'ev_line', action: 'update', id: 'line-1', data: { quantity: 9 }, expectedVersion: ctx.asRead.line.updated_at },
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'from B' }, expectedVersion: ctx.asRead.invoice.updated_at },
    ]);
    expect(answer.status).toBe(409);
    expect(answer.body.code).toBe('CONCURRENT_UPDATE');
    expect(answer.body.failedOperation).toEqual({ index: 1, object: 'ev_invoice' });
    expect(answer.body.currentVersion).toBe(afterA.updated_at);
    expect(answer.body.currentRecord?.memo).toBe('from A');
    // Nothing in the batch landed.
    expect((await ctx.read('ev_invoice', 'inv-1')).memo).toBe('from A');
    expect((await ctx.read('ev_line', 'line-1')).quantity).toBe(1);

    // Overwrite: the same batch re-keyed to the version the 409 named commits.
    await tick();
    const overwrite = await ctx.batch([
      { object: 'ev_line', action: 'update', id: 'line-1', data: { quantity: 9 }, expectedVersion: ctx.asRead.line.updated_at },
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'from B' }, expectedVersion: answer.body.currentVersion },
    ]);
    expect(overwrite.status).toBe(200);
    expect((await ctx.read('ev_invoice', 'inv-1')).memo).toBe('from B');
    expect((await ctx.read('ev_line', 'line-1')).quantity).toBe(9);
    // The echo carries the record's new version for the next save.
    expect(overwrite.body.results[1].updated_at).toBe((await ctx.read('ev_invoice', 'inv-1')).updated_at);
  });

  it('a child row is stale: 409 naming op 1, and the fresh parent write before it is undone', async () => {
    const ctx = await boot();
    await ctx.engine.update('ev_line', { id: 'line-1', quantity: 5 });
    const afterA = await ctx.read('ev_line', 'line-1');
    // A's line write moved the invoice too (its roll-up): B holds that newer
    // invoice read, so only the line is stale.
    const invoiceNow = await ctx.read('ev_invoice', 'inv-1');
    await tick();

    const answer = await ctx.batch([
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'from B' }, expectedVersion: invoiceNow.updated_at },
      { object: 'ev_line', action: 'update', id: 'line-1', data: { quantity: 9 }, expectedVersion: ctx.asRead.line.updated_at },
    ]);
    expect(answer.status).toBe(409);
    expect(answer.body.code).toBe('CONCURRENT_UPDATE');
    expect(answer.body.failedOperation).toEqual({ index: 1, object: 'ev_line' });
    expect(answer.body.currentVersion).toBe(afterA.updated_at);
    expect((await ctx.read('ev_invoice', 'inv-1')).memo).toBe('first');
    expect((await ctx.read('ev_line', 'line-1')).quantity).toBe(5);
  });

  it('a stale delete of a child row is refused the same way, and the row stays', async () => {
    const ctx = await boot();
    await ctx.engine.update('ev_line', { id: 'line-1', quantity: 5 });
    const invoiceNow = await ctx.read('ev_invoice', 'inv-1');
    await tick();
    const answer = await ctx.batch([
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'from B' }, expectedVersion: invoiceNow.updated_at },
      { object: 'ev_line', action: 'delete', id: 'line-1', expectedVersion: ctx.asRead.line.updated_at },
    ]);
    expect(answer.status).toBe(409);
    expect(answer.body.code).toBe('CONCURRENT_UPDATE');
    expect(answer.body.failedOperation).toEqual({ index: 1, object: 'ev_line' });
    expect(await ctx.read('ev_line', 'line-1')).not.toBeNull();
    expect((await ctx.read('ev_invoice', 'inv-1')).memo).toBe('first');
  });

  it('control: every version current commits every op, a delete included', async () => {
    const ctx = await boot();
    const answer = await ctx.batch([
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'from B' }, expectedVersion: ctx.asRead.invoice.updated_at },
      { object: 'ev_line', action: 'create', data: { id: 'line-2', invoice: 'inv-1', quantity: 2 } },
      { object: 'ev_line', action: 'delete', id: 'line-1', expectedVersion: ctx.asRead.line.updated_at },
    ]);
    expect(answer.status).toBe(200);
    expect(answer.body.results[0].memo).toBe('from B');
    expect(answer.body.results[2]).toBe(true);
    expect((await ctx.read('ev_invoice', 'inv-1')).memo).toBe('from B');
    expect(await ctx.read('ev_line', 'line-1')).toBeNull();
    expect((await ctx.read('ev_line', 'line-2')).quantity).toBe(2);
  });

  it('a line write that moves the header through its roll-up is not a conflict for the header written after it', async () => {
    const ctx = await boot();
    const answer = await ctx.batch([
      { object: 'ev_line', action: 'update', id: 'line-1', data: { quantity: 4 }, expectedVersion: ctx.asRead.line.updated_at },
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'closed' }, expectedVersion: ctx.asRead.invoice.updated_at },
    ]);
    expect(answer.status).toBe(200);
    const invoice = await ctx.read('ev_invoice', 'inv-1');
    expect(invoice.memo).toBe('closed');
    expect(invoice.quantity_sum).toBe(4);
  });

  it('control: an op with no version writes unguarded, as before', async () => {
    const ctx = await boot();
    await ctx.engine.update('ev_invoice', { id: 'inv-1', memo: 'from A' });
    const answer = await ctx.batch([
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'from B' } },
    ]);
    expect(answer.status).toBe(200);
    expect((await ctx.read('ev_invoice', 'inv-1')).memo).toBe('from B');
  });
});

describe('[#42729] a version token the batch cannot judge is refused before anything runs', () => {
  it('a blank token: 400 VALIDATION_FAILED naming the op, nothing written', async () => {
    const ctx = await boot();
    const answer = await ctx.batch([
      { object: 'ev_line', action: 'update', id: 'line-1', data: { quantity: 9 } },
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'x' }, expectedVersion: '  ' },
    ]);
    expect(answer.status).toBe(400);
    expect(answer.body.error.code).toBe('VALIDATION_FAILED');
    expect(answer.body.error.details.failedOperation).toEqual({ index: 1, object: 'ev_invoice' });
    expect((await ctx.read('ev_line', 'line-1')).quantity).toBe(1);
  });

  it('a token on an op that addresses a record this batch creates: 400 VALIDATION_FAILED naming the op, nothing written', async () => {
    const ctx = await boot();
    const answer = await ctx.batch([
      { object: 'ev_line', action: 'create', data: { id: 'line-2', invoice: 'inv-1', quantity: 2 } },
      { object: 'ev_line', action: 'update', data: { id: { $ref: 0 }, quantity: 3 }, expectedVersion: ctx.asRead.line.updated_at },
    ]);
    expect(answer.status).toBe(400);
    expect(answer.body.error.code).toBe('VALIDATION_FAILED');
    expect(answer.body.error.details.failedOperation).toEqual({ index: 1, object: 'ev_line' });
    expect(await ctx.read('ev_line', 'line-2')).toBeNull();
  });

  it('a token on a create: 400 VALIDATION_FAILED at expectedVersion, nothing written', async () => {
    const ctx = await boot();
    const answer = await ctx.batch([
      { object: 'ev_line', action: 'create', data: { id: 'line-2', invoice: 'inv-1' }, expectedVersion: ctx.asRead.line.updated_at },
    ]);
    expect(answer.status).toBe(400);
    expect(answer.body.code).toBe('VALIDATION_FAILED');
    expect(answer.body.fields?.[0]?.field).toBe('operations.0.expectedVersion');
    expect(await ctx.read('ev_line', 'line-2')).toBeNull();
  });

  it('a JSON null token: 400 VALIDATION_FAILED at expectedVersion (the single door reads a body null as no token), nothing written', async () => {
    const ctx = await boot();
    const answer = await ctx.batch([
      { object: 'ev_line', action: 'update', id: 'line-1', data: { quantity: 9 }, expectedVersion: null },
    ]);
    expect(answer.status).toBe(400);
    expect(answer.body.code).toBe('VALIDATION_FAILED');
    expect(answer.body.fields?.[0]?.field).toBe('operations.0.expectedVersion');
    expect((await ctx.read('ev_line', 'line-1')).quantity).toBe(1);
  });

  it('a protocol without assertRecordVersion: 501 NOT_IMPLEMENTED for a versioned batch, nothing written; an unversioned batch still runs', async () => {
    const ctx = await boot({ withoutVersionCheck: true });
    const answer = await ctx.batch([
      { object: 'ev_line', action: 'update', id: 'line-1', data: { quantity: 9 } },
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'x' }, expectedVersion: ctx.asRead.invoice.updated_at },
    ]);
    expect(answer.status).toBe(501);
    expect(answer.body.error.code).toBe('NOT_IMPLEMENTED');
    expect((await ctx.read('ev_line', 'line-1')).quantity).toBe(1);
    expect((await ctx.read('ev_invoice', 'inv-1')).memo).toBe('first');

    const control = await ctx.batch([{ object: 'ev_line', action: 'update', id: 'line-1', data: { quantity: 9 } }]);
    expect(control.status).toBe(200);
    expect((await ctx.read('ev_line', 'line-1')).quantity).toBe(9);
  });
});

describe('[#42729] one 409 shape: a stale batch op answers what the single-record door answers', () => {
  // Both doors reach the protocol's one check (`assertVersionMatch`, which
  // throws `ConcurrentUpdateError`) and the error door's one arm for it
  // (`mapDataError`). The batch adds only `failedOperation`; every other
  // field, the message included, is the single door's.
  const withoutOp = (body: any) => { const { failedOperation: _op, ...rest } = body; return rest; };

  it('a stale update: the batch body is the PATCH body plus failedOperation', async () => {
    const ctx = await boot();
    await ctx.engine.update('ev_invoice', { id: 'inv-1', memo: 'from A' });
    await tick();
    const stale = ctx.asRead.invoice.updated_at;
    const viaBatch = await ctx.batch([
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'from B' }, expectedVersion: stale },
    ]);
    const viaPatch = await ctx.single('PATCH', 'ev_invoice', 'inv-1', stale, { memo: 'from B' });
    expect(viaPatch.status).toBe(409);
    expect(viaBatch.status).toBe(viaPatch.status);
    expect(viaBatch.body.failedOperation).toEqual({ index: 0, object: 'ev_invoice' });
    expect(viaPatch.body.failedOperation).toBeUndefined();
    expect(withoutOp(viaBatch.body)).toEqual(viaPatch.body);
    expect(viaPatch.body.code).toBe('CONCURRENT_UPDATE');
    expect(typeof viaPatch.body.currentVersion).toBe('string');
    expect(viaPatch.body.currentRecord?.memo).toBe('from A');
    expect((await ctx.read('ev_invoice', 'inv-1')).memo).toBe('from A');
  });

  it('a stale delete: the batch body is the DELETE body plus failedOperation', async () => {
    const ctx = await boot();
    await ctx.engine.update('ev_line', { id: 'line-1', quantity: 5 });
    await tick();
    const stale = ctx.asRead.line.updated_at;
    const viaBatch = await ctx.batch([{ object: 'ev_line', action: 'delete', id: 'line-1', expectedVersion: stale }]);
    const viaDelete = await ctx.single('DELETE', 'ev_line', 'line-1', stale);
    expect(viaDelete.status).toBe(409);
    expect(viaBatch.status).toBe(viaDelete.status);
    expect(withoutOp(viaBatch.body)).toEqual(viaDelete.body);
    expect(viaDelete.body.code).toBe('CONCURRENT_UPDATE');
    expect(await ctx.read('ev_line', 'line-1')).not.toBeNull();
  });
});

/**
 * What only a second connection can show (one 200, one 409) is in
 * `cross-object-batch-version-lock.test.ts`. Here: the
 * reads the version phase sends to the driver, which need no server.
 */
describe('[#43202] the version phase locks every versioned row before it compares one', () => {
  /**
   * Every read the driver runs, in order, with whether it asked for the row
   * locks, and with the strength where the lock is a hold of the engine
   * (`rowHoldFor`) and not of the version phase: an update of a line holds the
   * invoice whose total it moves. `total` marks the read a recompute decides on:
   * the invoice's stored total, under the lock its write would take (#46412).
   */
  function traceReads(engine: ObjectQL) {
    const driver: any = engine.getDriverForObject('ev_invoice');
    const reads: Array<{ object: string; where: unknown; lock: boolean; hold: unknown; total: boolean; transaction: unknown }> = [];
    for (const verb of ['find', 'findOne'] as const) {
      const run = driver[verb].bind(driver);
      vi.spyOn(driver, verb).mockImplementation(async (object: any, query: any, options: any) => {
        const hold = Object.getOwnPropertySymbols(options ?? {}).find((key) => key.description === 'objectstack.rowHold');
        reads.push({ object, where: query?.where, lock: options?.lockRows === true, hold: hold && options[hold], total: query?.fields?.includes('quantity_sum') === true, transaction: options?.transaction });
        return run(object, query, options);
      });
    }
    return { driver, reads };
  }

  it('by table and id whatever the op order, in the batch\'s own transaction, and an op with no version is not locked', async () => {
    const ctx = await boot();
    await ctx.engine.insert('ev_line', { id: 'line-0', invoice: 'inv-1', quantity: 4 });
    await ctx.engine.insert('ev_line', { id: 'line-2', invoice: 'inv-1', quantity: 5 });
    const invoice = await ctx.read('ev_invoice', 'inv-1');
    const line0 = await ctx.read('ev_line', 'line-0');
    await tick();
    const { reads } = traceReads(ctx.engine);
    const answer = await ctx.batch([
      { object: 'ev_line', action: 'update', id: 'line-2', data: { quantity: 6 } },
      { object: 'ev_line', action: 'update', id: 'line-1', data: { quantity: 2 }, expectedVersion: ctx.asRead.line.updated_at },
      { object: 'ev_line', action: 'delete', id: 'line-0', expectedVersion: line0.updated_at },
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'mine' }, expectedVersion: invoice.updated_at },
    ]);
    expect(answer.status).toBe(200);

    const inTransaction = reads.filter((r) => r.transaction !== undefined);
    // The first reads of the transaction, so no comparison fixes a snapshot before the last lock.
    expect(inTransaction.slice(0, 3).map((r) => [r.object, r.lock])).toEqual([
      ['ev_invoice', true], ['ev_line', true], [expect.any(String), false],
    ]);
    expect(inTransaction[0]!.where).toEqual({ id: { $in: ['inv-1'] } });
    expect([...(inTransaction[1]!.where as any).id.$in].sort()).toEqual(['line-0', 'line-1']);
    expect(inTransaction.filter((r) => r.lock && !r.hold && !r.total)).toHaveLength(2);
    // Two of the ops move the total of one invoice: it is held once.
    expect(inTransaction.filter((r) => r.hold).map((r) => [r.object, r.hold])).toEqual([['ev_invoice', 'change']]);
    // Their recompute runs once, and reads that one invoice.
    expect(inTransaction.filter((r) => r.total).map((r) => [r.object, r.lock, r.where])).toEqual([['ev_invoice', true, { id: 'inv-1' }]]);
    expect(new Set(inTransaction.map((r) => r.transaction)).size).toBe(1);
  });

  it('a row outside the caller\'s read scope is not locked, and the row beside it is', async () => {
    const ctx = await boot();
    await ctx.engine.insert('ev_invoice', { id: 'inv-2', memo: 'not yours' });
    const other = await ctx.read('ev_invoice', 'inv-2');
    // The scope a security layer composes onto the caller's reads.
    ctx.engine.registerMiddleware(async (op, next) => {
      if (op.operation === 'find' && op.object === 'ev_invoice' && op.context?.userId === 'test-user' && op.ast) {
        op.ast.where = { $and: [op.ast.where ?? {}, { memo: { $ne: 'not yours' } }] };
      }
      await next();
    });
    const { reads } = traceReads(ctx.engine);
    await ctx.batch([
      { object: 'ev_invoice', action: 'update', id: 'inv-2', data: { memo: 'mine' }, expectedVersion: other.updated_at },
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'mine' }, expectedVersion: ctx.asRead.invoice.updated_at },
    ]);
    expect(reads.filter((r) => r.lock).map((r) => r.where)).toEqual([{ id: { $in: ['inv-1'] } }]);
    // Asked before the transaction, so no plain read precedes a lock inside it.
    expect(reads[0]!.transaction).toBeUndefined();
    expect(reads.find((r) => r.transaction !== undefined)!.lock).toBe(true);
  });

  it('an object the caller is refused the read of is not locked by the version phase, and the batch answers as it did without the lock', async () => {
    const ctx = await boot();
    ctx.engine.registerMiddleware(async (op, next) => {
      if (op.operation === 'find' && op.object === 'ev_invoice' && op.context?.userId === 'test-user') {
        throw Object.assign(new Error('read refused'), { code: 'PERMISSION_DENIED', status: 403 });
      }
      await next();
    });
    const { reads } = traceReads(ctx.engine);
    const answer = await ctx.batch([
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'mine' }, expectedVersion: ctx.asRead.invoice.updated_at },
      { object: 'ev_line', action: 'update', id: 'line-1', data: { quantity: 2 }, expectedVersion: ctx.asRead.line.updated_at },
    ]);
    expect(answer.status).toBe(200);
    expect(reads.filter((r) => r.lock).map((r) => [r.object, r.hold, r.total])).toEqual([
      ['ev_line', undefined, false], ['ev_invoice', 'change', false], ['ev_invoice', undefined, true],
    ]);
  });

  it('a batch with no version sends no lock', async () => {
    const ctx = await boot();
    const { reads } = traceReads(ctx.engine);
    const answer = await ctx.batch([{ object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'mine' } }]);
    expect(answer.status).toBe(200);
    expect(reads.filter((r) => r.lock)).toEqual([]);
  });

  const versioned = (ctx: Awaited<ReturnType<typeof boot>>) => ctx.batch([
    { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'mine' }, expectedVersion: ctx.asRead.invoice.updated_at },
  ]);

  it('[#47276] on a default datasource the project declares, that datasource\'s driver is asked, in the batch\'s transaction', async () => {
    const ctx = await boot({ declaredDefault: true });
    const { driver, reads } = traceReads(ctx.engine);
    expect(driver.name).toBe('home');
    expect((await versioned(ctx)).status).toBe(200);
    const locks = reads.filter((r) => r.lock);
    expect(locks.map((r) => r.where)).toEqual([{ id: { $in: ['inv-1'] } }]);
    expect(locks[0]!.transaction).toBeDefined();
    expect(reads.find((r) => r.transaction !== undefined)).toBe(locks[0]);
  });

  it('[#47276] an engine that does not say which objects a transaction covers: its default driver is asked, and no other', async () => {
    for (const [declaredDefault, asked] of [[false, 1], [true, 0]] as const) {
      const ctx = await boot({ declaredDefault });
      Object.assign(ctx.engine, { canRequireTransaction: undefined });
      const { reads } = traceReads(ctx.engine);
      expect((await versioned(ctx)).status).toBe(200);
      expect(reads.filter((r) => r.lock)).toHaveLength(asked);
    }
  });

  it('a driver that does not declare supports.lockRows is not asked, and the version is still compared', async () => {
    const ctx = await boot();
    await ctx.engine.update('ev_invoice', { id: 'inv-1', memo: 'from A' });
    const { driver, reads } = traceReads(ctx.engine);
    const { lockRows: _dropped, ...supports } = driver.supports;
    vi.spyOn(driver, 'supports', 'get').mockReturnValue(supports);
    const answer = await ctx.batch([
      { object: 'ev_invoice', action: 'update', id: 'inv-1', data: { memo: 'from B' }, expectedVersion: ctx.asRead.invoice.updated_at },
    ]);
    expect(answer.status).toBe(409);
    expect(answer.body.code).toBe('CONCURRENT_UPDATE');
    expect(reads.filter((r) => r.lock)).toEqual([]);
  });
});
