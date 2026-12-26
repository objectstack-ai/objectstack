// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// Cross-object transactional batch route (POST {basePath}/batch, issue #1604 /
// ADR-0034). Engine-level atomicity is covered in
// objectql/src/engine-ambient-transaction.test.ts; this suite is the
// REST-boundary contract ADR-0034 flagged as missing: request validation,
// per-op API-exposure enforcement, $ref resolution, and error surfacing.

import { describe, it, expect, vi } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { PackageScopedNameRefusedError, packageScopedRefusalMessage } from '@objectstack/core';
import { CrossObjectBatchResponseSchema } from '@objectstack/spec/api';
// Paid during collection, not inside a case's clocked window: the route
// source reaches `@objectstack/objectql` through a dynamic import.
import '@objectstack/objectql';
import { RestServer } from './rest-server';

// ── helpers ──────────────────────────────────────────────────────────────────

function mockServer() {
  return {
    get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
    use: vi.fn(), listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
  };
}

function mockRes() {
  const res: any = { statusCode: 200, body: undefined };
  res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
  res.json = vi.fn((b: any) => { res.body = b; return res; });
  res.end = vi.fn(() => res);
  return res;
}

/**
 * A fake ObjectQL whose `transaction(cb)` runs the callback and rethrows on
 * failure (mirroring commit-on-success / rollback-on-throw). `insert` returns a
 * freshly-minted id so `$ref` resolution and index-aligned results are testable.
 */
function makeQl(overrides: Partial<Record<'insert' | 'update' | 'delete', any>> = {}) {
  let seq = 0;
  const ql: any = {
    transaction: vi.fn(async (cb: any, ctx: any) => cb({ __trx: true, ctx })),
    insert: overrides.insert ?? vi.fn(async (_object: string, data: any) => ({ id: `id_${++seq}`, ...data })),
    // Both defaults open with the producer's own dispatch predicate rather than
    // a hand-mirrored `if` (#4434 / #5480). Until #9877 the gate could not read
    // either of them: a `??` default is a BinaryExpression, so `implOf` answered
    // null and these two doubles sat in NEITHER the pinned population nor the
    // baseline — absent, which reads as clean. The delete double in particular
    // is never driven by this suite, which is exactly the shape #4434 shipped.
    update: overrides.update ?? vi.fn(async (_object: string, data: any, options?: any) => {
      assertEngineUpdateDispatch(data, options);
      return { ...data };
    }),
    delete: overrides.delete ?? vi.fn(async (_object: string, options: any) => {
      assertEngineDeleteDispatch(options);
      return { success: true, id: options?.where?.id };
    }),
  };
  return ql;
}

/**
 * A fake `createData` standing in for the protocol's create ingress (#3835):
 * the batch's create ops go through it rather than calling `ql.insert`, so the
 * #3043 static-`readonly` strip applies to a batch create exactly as it does to
 * `POST /data/:object`. Delegates to the same `ql.insert` the other ops use, so
 * assertions about what reached the engine still read off `ql.insert`.
 */
function makeCreateData(ql: any, opts: { readonlyFields?: string[] } = {}) {
  const readonlyFields = opts.readonlyFields ?? [];
  return vi.fn(async (request: any) => {
    const supplied = request?.data ?? {};
    const stripped: string[] = readonlyFields.filter((f) => f in supplied);
    const data = { ...supplied };
    for (const f of stripped) delete data[f];
    const record = await ql.insert(request.object, data, { context: request.context });
    return {
      object: request.object,
      id: record?.id,
      record,
      ...(stripped.length > 0
        ? { droppedFields: [{ object: request.object, fields: stripped, reason: 'readonly' }] }
        : {}),
    };
  });
}

/** Build a RestServer with an optional ObjectQL provider and object metadata. */
function buildServer(opts: { ql?: any; objects?: any[]; readonlyFields?: string[] } = {}) {
  const server = mockServer();
  const protocol: any = {
    getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '' } }),
    getMetaTypes: vi.fn().mockResolvedValue([]),
    getMetaItems: vi.fn().mockResolvedValue(opts.objects ?? []),
    createData: opts.ql
      ? makeCreateData(opts.ql, { readonlyFields: opts.readonlyFields ?? [] })
      : vi.fn(),
  };
  const objectQLProvider = opts.ql ? async () => opts.ql : undefined;
  const rest = new RestServer(
    server as any, protocol as any, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined, // kernelManager, envRegistry, defaultEnvIdProvider, authServiceProvider
    objectQLProvider,                           // objectQLProvider (positional arg #8)
  );
  (rest as any).resolveExecCtx = async () => ({ userId: 'test-user' });
  rest.registerRoutes();
  const route = rest.getRoutes().find(
    (r) => r.method === 'POST' && (r.metadata?.summary ?? '').startsWith('Cross-object'),
  );
  return { route, protocol };
}

/** POST a body at the cross-object batch route and return the mock response. */
async function post(route: any, body: any) {
  const res = mockRes();
  await route!.handler({ method: 'POST', params: {}, headers: {}, body } as any, res);
  return res;
}

// ── registration ─────────────────────────────────────────────────────────────

describe('POST {basePath}/batch — cross-object transactional batch', () => {
  it('registers the route under the data/batch tags', () => {
    const { route } = buildServer({ ql: makeQl() });
    expect(route).toBeTruthy();
    expect(route!.metadata?.tags).toEqual(expect.arrayContaining(['data', 'batch']));
  });

  it('returns 501 with a NOT_IMPLEMENTED code when the runtime has no transactional ObjectQL', async () => {
    const { route } = buildServer({}); // no ql provider
    const res = await post(route, { operations: [{ object: 'account', data: {} }] });
    expect(res.statusCode).toBe(501);
    // Typed like every other 501 (#4067) so clients key on the code, not the prose.
    expect(res.body.code).toBe('NOT_IMPLEMENTED');
  });

  // ── happy path ───────────────────────────────────────────────────────────

  it('commits multiple ops in one transaction and returns index-aligned results', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql });
    const res = await post(route, {
      operations: [
        { object: 'project', action: 'create', data: { name: 'Apollo' } },
        { object: 'task', action: 'create', data: { title: 'Kickoff' } },
      ],
    });
    expect(res.statusCode).toBe(200);
    expect(ql.transaction).toHaveBeenCalledTimes(1);
    expect(ql.insert).toHaveBeenCalledTimes(2);
    expect(res.body.results).toHaveLength(2);
    expect(res.body.results[0]).toMatchObject({ id: 'id_1', name: 'Apollo' });
    expect(res.body.results[1]).toMatchObject({ id: 'id_2', title: 'Kickoff' });
  });

  it('resolves { $ref: <opIndex> } to an earlier create\'s id (master-detail)', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql });
    const res = await post(route, {
      operations: [
        { object: 'project', action: 'create', data: { name: 'Apollo' } },
        { object: 'task', action: 'create', data: { title: 'Kickoff', project: { $ref: 0 } } },
      ],
    });
    expect(res.statusCode).toBe(200);
    // The child's FK was rewritten from { $ref: 0 } to the parent's generated id.
    const childData = ql.insert.mock.calls[1][1];
    expect(childData.project).toBe('id_1');
  });

  it('defaults a missing action to create', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql });
    const res = await post(route, { operations: [{ object: 'account', data: { name: 'X' } }] });
    expect(res.statusCode).toBe(200);
    expect(ql.insert).toHaveBeenCalledTimes(1);
  });

  it('returns an empty result set for zero operations without opening a transaction', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql });
    const res = await post(route, { operations: [] });
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ results: [] });
    expect(ql.transaction).not.toHaveBeenCalled();
  });

  // ── atomicity / rollback surfacing ────────────────────────────────────────

  it('surfaces a failing op with its mapped status (atomic rollback, not partial success)', async () => {
    const insert = vi.fn()
      .mockResolvedValueOnce({ id: 'id_1', name: 'Apollo' })
      .mockRejectedValueOnce(Object.assign(new Error('bad'), { code: 'VALIDATION_FAILED', name: 'ValidationError' }));
    const ql = makeQl({ insert });
    const { route } = buildServer({ ql });
    const res = await post(route, {
      operations: [
        { object: 'project', action: 'create', data: { name: 'Apollo' } },
        { object: 'task', action: 'create', data: {} },
      ],
    });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    // No success envelope is returned when the transaction threw.
    expect(res.body.results).toBeUndefined();
  });

  it('rejects an unresolvable $ref with 400 BATCH_UNRESOLVED_REF', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql });
    const res = await post(route, {
      operations: [{ object: 'task', action: 'create', data: { project: { $ref: 5 } } }],
    });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('BATCH_UNRESOLVED_REF');
  });

  // ── per-object API-exposure enforcement (ADR-0049) ────────────────────────

  it('blocks a write to an API-disabled object with 404 before opening a transaction', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql, objects: [{ name: 'secret', enable: { apiEnabled: false } }] });
    const res = await post(route, { operations: [{ object: 'secret', action: 'create', data: {} }] });
    expect(res.statusCode).toBe(404);
    expect(res.body.code).toBe('OBJECT_API_DISABLED');
    expect(ql.transaction).not.toHaveBeenCalled();
  });

  it('blocks an operation absent from the apiMethods whitelist with 405', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql, objects: [{ name: 'ledger', enable: { apiMethods: ['read'] } }] });
    const res = await post(route, { operations: [{ object: 'ledger', action: 'create', data: {} }] });
    expect(res.statusCode).toBe(405);
    expect(res.body.code).toBe('OBJECT_API_METHOD_NOT_ALLOWED');
    expect(ql.transaction).not.toHaveBeenCalled();
  });

  it('allows an operation that IS in the apiMethods whitelist (with bulk)', async () => {
    // #3391: the cross-object batch is a bulk surface — the object must grant the
    // `bulk` primitive AND the child write (bulk ∧ create).
    const ql = makeQl();
    const { route } = buildServer({ ql, objects: [{ name: 'ledger', enable: { apiMethods: ['create', 'bulk'] } }] });
    const res = await post(route, { operations: [{ object: 'ledger', action: 'create', data: { amount: 1 } }] });
    expect(res.statusCode).toBe(200);
    expect(ql.transaction).toHaveBeenCalledTimes(1);
  });

  it('blocks a batch write when the object grants the child but not the bulk primitive (405, #3391)', async () => {
    // create is whitelisted but `bulk` is not → the batch/Many surface is closed.
    const ql = makeQl();
    const { route } = buildServer({ ql, objects: [{ name: 'ledger', enable: { apiMethods: ['create'] } }] });
    const res = await post(route, { operations: [{ object: 'ledger', action: 'create', data: { amount: 1 } }] });
    expect(res.statusCode).toBe(405);
    expect(res.body.code).toBe('OBJECT_API_METHOD_NOT_ALLOWED');
    // the 405 body carries the EFFECTIVE operation set, not the raw whitelist
    expect(res.body.allowed).toContain('create');
    expect(res.body.allowed).not.toContain('bulk');
    expect(ql.transaction).not.toHaveBeenCalled();
  });

  it('blocks a batch write when the object grants bulk but not the child (405, #3391)', async () => {
    // bulk is present but the object cannot create → bulk ∧ create fails.
    const ql = makeQl();
    const { route } = buildServer({ ql, objects: [{ name: 'ledger', enable: { apiMethods: ['bulk', 'update'] } }] });
    const res = await post(route, { operations: [{ object: 'ledger', action: 'create', data: { amount: 1 } }] });
    expect(res.statusCode).toBe(405);
    expect(res.body.code).toBe('OBJECT_API_METHOD_NOT_ALLOWED');
    expect(ql.transaction).not.toHaveBeenCalled();
  });

  // ── write observability (#3794) ───────────────────────────────────────────
  //
  // The console's record form saves a master-detail record through THIS route,
  // so a `readonlyWhen`-locked field edited in that form was stripped by the
  // engine and the response said nothing — the user saw "updated successfully"
  // over a value that never changed. Every other write path already reports its
  // strips (#3431/#3455); this one now does too.

  it('surfaces engine-stripped fields as droppedFields tagged with the op index', async () => {
    const ql = makeQl({
      update: vi.fn(async (_object: string, data: any, opts: any) => {
        opts?.onFieldsDropped?.({ object: 'invoice', fields: ['tax_rate'], reason: 'readonly_when' });
        const { tax_rate: _stripped, ...kept } = data;
        return kept;
      }),
    });
    const { route } = buildServer({ ql });
    const res = await post(route, {
      operations: [
        { object: 'account', action: 'create', data: { name: 'Acme' } },
        { object: 'invoice', action: 'update', id: 'inv_1', data: { status: 'paid', tax_rate: 9 } },
      ],
    });
    expect(res.statusCode).toBe(200);
    // The batch still committed — a strip is legal semantics, not an error.
    expect(res.body.results).toHaveLength(2);
    expect(res.body.droppedFields).toEqual([
      { object: 'invoice', fields: ['tax_rate'], reason: 'readonly_when', index: 1 },
    ]);
  });

  it('omits droppedFields entirely when nothing was stripped', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql });
    const res = await post(route, { operations: [{ object: 'account', data: { name: 'Acme' } }] });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toHaveProperty('droppedFields');
  });

  // ── save notice (#45421) ──────────────────────────────────────────────────
  //
  // What a hook tells the person who saved (`ctx.notice`) reached the answer of
  // `PATCH /data/:object/:id` and not this one, so a form with a table of
  // related records, which saves through this route, never showed it.

  it('answers the notice of each operation that set one, created or updated, tagged with the op index', async () => {
    const ql = makeQl({
      update: vi.fn(async (_object: string, data: any, opts: any) => {
        opts?.onNotice?.('First thought');
        opts?.onNotice?.('Planned together: MAIN, SHOP.');
        return { ...data };
      }),
    });
    const { route, protocol } = buildServer({ ql });
    const create = protocol.createData;
    protocol.createData = vi.fn(async (request: any) => ({
      ...(await create(request)),
      ...(request.object === 'unit' ? { notice: 'Unit added' } : {}),
    }));
    const res = await post(route, {
      operations: [
        { object: 'account', action: 'create', data: { name: 'Acme' } },
        { object: 'item', action: 'update', id: 'item_1', data: { planned_by: 'need' } },
        { object: 'unit', action: 'create', data: { item: 'item_1' } },
      ],
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.results).toHaveLength(3);
    // The last call of one write wins, as on the single-record door.
    expect(res.body.notices).toEqual([
      { index: 1, notice: 'Planned together: MAIN, SHOP.' },
      { index: 2, notice: 'Unit added' },
    ]);
    // Beside the records, never on one: a record may have a field of that name.
    for (const result of res.body.results) expect(result).not.toHaveProperty('notice');
    expect(CrossObjectBatchResponseSchema.parse(res.body)).toEqual(res.body);
  });

  it('omits notices entirely when no hook set one, or set nothing readable', async () => {
    const ql = makeQl({
      update: vi.fn(async (_object: string, data: any, opts: any) => {
        opts?.onNotice?.('  ');
        opts?.onNotice?.(42);
        return { ...data };
      }),
    });
    const { route } = buildServer({ ql });
    const res = await post(route, {
      operations: [
        { object: 'account', data: { name: 'Acme' } },
        { object: 'item', action: 'update', id: 'item_1', data: { planned_by: 'need' } },
      ],
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toHaveProperty('notices');
  });

  it('answers a refused batch without the notices its earlier operations set', async () => {
    const ql = makeQl({
      update: vi.fn(async (_object: string, data: any, opts: any) => {
        if (data.id === 'item_2') throw Object.assign(new Error('locked'), { status: 409, code: 'RECORD_LOCKED' });
        opts?.onNotice?.('Planned together: MAIN, SHOP.');
        return { ...data };
      }),
    });
    const { route } = buildServer({ ql });
    const res = await post(route, {
      operations: [
        { object: 'item', action: 'update', id: 'item_1', data: { planned_by: 'need' } },
        { object: 'item', action: 'update', id: 'item_2', data: { planned_by: 'need' } },
      ],
    });
    expect(res.statusCode).toBe(409);
    expect(JSON.stringify(res.body)).not.toContain('Planned together');
  });

  // ── advisory validation warnings (#45523) ─────────────────────────────────
  //
  // A rule of severity `warning` or `info` lets the write through and says
  // something about it. `PATCH /data/:object/:id` answers that as `warnings`;
  // this route dropped it, so a form with a table of related records never
  // showed the warning the rule was written for.

  const advisory = (rule: string, message: string, severity: 'warning' | 'info' = 'warning') =>
    ({ rule, severity, field: '_record', code: 'rule_violation', message });

  it('answers the advisory rule hits of each operation, created or updated, tagged with the op index', async () => {
    const high = advisory('high_discount', 'Discount above 30%');
    const past = advisory('past_date', 'The date is in the past', 'info');
    const stock = advisory('low_stock', 'Fewer than 5 left');
    const ql = makeQl({
      update: vi.fn(async (_object: string, data: any, opts: any) => {
        opts?.onValidationAdvisory?.(high);
        opts?.onValidationAdvisory?.(past);
        return { ...data };
      }),
    });
    const { route, protocol } = buildServer({ ql });
    const create = protocol.createData;
    protocol.createData = vi.fn(async (request: any) => ({
      ...(await create(request)),
      ...(request.object === 'unit' ? { warnings: [stock] } : {}),
    }));
    const res = await post(route, {
      operations: [
        { object: 'account', action: 'create', data: { name: 'Acme' } },
        { object: 'item', action: 'update', id: 'item_1', data: { discount: 40 } },
        { object: 'unit', action: 'create', data: { item: 'item_1' } },
      ],
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.warnings).toEqual([
      { ...high, index: 1 },
      { ...past, index: 1 },
      { ...stock, index: 2 },
    ]);
    // Beside the records, never on one: a record may have a field of that name.
    for (const result of res.body.results) expect(result).not.toHaveProperty('warnings');
    expect(CrossObjectBatchResponseSchema.parse(res.body)).toEqual(res.body);
  });

  it('omits warnings entirely when no advisory rule hit', async () => {
    const { route } = buildServer({ ql: makeQl() });
    const res = await post(route, {
      operations: [
        { object: 'account', data: { name: 'Acme' } },
        { object: 'item', action: 'update', id: 'item_1', data: { discount: 10 } },
      ],
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toHaveProperty('warnings');
  });

  it('answers a refused batch without the advisory hits of its earlier operations', async () => {
    const ql = makeQl({
      update: vi.fn(async (_object: string, data: any, opts: any) => {
        if (data.id === 'item_2') throw Object.assign(new Error('locked'), { status: 409, code: 'RECORD_LOCKED' });
        opts?.onValidationAdvisory?.(advisory('high_discount', 'Discount above 30%'));
        return { ...data };
      }),
    });
    const { route } = buildServer({ ql });
    const res = await post(route, {
      operations: [
        { object: 'item', action: 'update', id: 'item_1', data: { discount: 40 } },
        { object: 'item', action: 'update', id: 'item_2', data: { discount: 40 } },
      ],
    });
    expect(res.statusCode).toBe(409);
    expect(JSON.stringify(res.body)).not.toContain('Discount above 30%');
  });

  // ── create ingress parity (#3835) ─────────────────────────────────────────
  //
  // When this was written the #3043 strip that stops a non-system caller from
  // seeding a read-only column lived at the protocol's create ingress, because
  // the engine's INSERT path was static-`readonly`-exempt (#3413). This route
  // used to call `ql.insert` directly and skip that ingress, so `readonly`
  // meant two different things depending on which create endpoint you used.
  // Since the maintainer ruling of 2026-09-03 (option C, #14147) the strip
  // runs inside `engine.insert` for every non-system caller and the ingress
  // copy is deleted, so both create routes are stripped identically. The
  // routing pinned below stands on what the ingress still owns: the #3770
  // object-existence gate, the #7823 `internal: true` response strip and the
  // `droppedFields` relay — one create ingress, one response contract.

  it('routes create ops through the protocol create ingress, not ql.insert', async () => {
    const ql = makeQl();
    const { route, protocol } = buildServer({ ql });
    const res = await post(route, {
      operations: [{ object: 'account', action: 'create', data: { name: 'Acme' } }],
    });
    expect(res.statusCode).toBe(200);
    expect(protocol.createData).toHaveBeenCalledTimes(1);
    const request = protocol.createData.mock.calls[0][0];
    expect(request).toMatchObject({ object: 'account', data: { name: 'Acme' } });
    // The ingress must run INSIDE this transaction — same context the other ops
    // bind, or the create would commit independently of the rollback.
    expect(request.context).toMatchObject({ __trx: true });
  });

  it('strips a caller-forged readonly column on a batch create and reports it', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql, readonlyFields: ['approval_status'] });
    const res = await post(route, {
      operations: [
        { object: 'account', action: 'create', data: { name: 'Acme', approval_status: 'approved' } },
      ],
    });
    expect(res.statusCode).toBe(200);
    // Never reached the engine…
    expect(ql.insert).toHaveBeenCalledWith('account', { name: 'Acme' }, expect.anything());
    // …and the caller is told, tagged with the op that dropped it.
    expect(res.body.droppedFields).toEqual([
      { object: 'account', fields: ['approval_status'], reason: 'readonly', index: 0 },
    ]);
  });

  it('keeps $ref resolution working through the ingress', async () => {
    // `results` now holds the ingress's echoed record rather than the raw
    // engine return — a later op must still resolve `{ $ref: 0 }` to its id.
    const ql = makeQl();
    const { route } = buildServer({ ql });
    const res = await post(route, {
      operations: [
        { object: 'project', action: 'create', data: { name: 'Apollo' } },
        { object: 'task', action: 'create', data: { title: 'Kickoff', project: { $ref: 0 } } },
      ],
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.results[0].id).toBe('id_1');
    expect(ql.insert).toHaveBeenLastCalledWith(
      'task', { title: 'Kickoff', project: 'id_1' }, expect.anything(),
    );
  });

  // ── request validation ────────────────────────────────────────────────────

  it('rejects a non-atomic request (this endpoint is always atomic)', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql });
    const res = await post(route, { operations: [{ object: 'account', data: {} }], atomic: false });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('BATCH_NOT_ATOMIC');
    expect(ql.transaction).not.toHaveBeenCalled();
  });

  it('rejects an update op with no id', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql });
    const res = await post(route, { operations: [{ object: 'account', action: 'update', data: { name: 'X' } }] });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(ql.transaction).not.toHaveBeenCalled();
  });

  it('rejects a malformed operation (missing object) with 400', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql });
    const res = await post(route, { operations: [{ action: 'create', data: {} }] });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it('rejects an unknown action with 400', async () => {
    const ql = makeQl();
    const { route } = buildServer({ ql });
    const res = await post(route, { operations: [{ object: 'account', action: 'frobnicate', data: {} }] });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });
});

// ── a package-scoped refusal's candidates (ADR-0150 D5) ─────────────────────

/**
 * [#32744] The cross-object batch answers a package-scoped refusal (core's
 * `PackageScopedNameRefusedError`, or an error of its shape that crossed a
 * second copy of `@objectstack/core`) as every `/data` whole-request door
 * does: `409 RESOURCE_CONFLICT`, its sentence and code, plus
 * `details.candidates`. The member is answered only when every element of the
 * refusal's list is a holder of one of core's four kinds.
 */
describe('POST {basePath}/batch — a package-scoped refusal names its candidates', () => {
  const CANDIDATES = [
    { kind: 'package' as const, packageId: 'com.acme.crm' },
    { kind: 'package' as const, packageId: 'com.acme.sales' },
  ];
  const BASE = {
    status: 'refused' as const,
    reason: 'ambiguous-in-environment' as const,
    type: 'permission' as const,
    name: 'sales_rep',
    callerPackageId: null,
    candidates: CANDIDATES,
  };
  const REFUSAL = { ...BASE, message: packageScopedRefusalMessage(BASE) };
  /** [#35726] The refusal names the one op it is for. */
  const FAILED = { failedOperation: { index: 0, object: 'account' } };

  /** A refusal of the class's shape, carrying `candidates` as given. */
  const shaped = (candidates: unknown): Error => Object.assign(new Error(REFUSAL.message), {
    code: 'RESOURCE_CONFLICT',
    status: 409,
    refusal: { ...REFUSAL, candidates },
  });

  /** Drive one create or update op whose engine call throws `error`. */
  async function refuse(error: unknown, action: 'create' | 'update' = 'create') {
    const fail = vi.fn(async () => { throw error; });
    const ql = makeQl(action === 'create' ? { insert: fail } : { update: fail });
    const { route } = buildServer({ ql });
    const op = action === 'create'
      ? { object: 'account', action: 'create', data: { name: 'Acme' } }
      : { object: 'account', action: 'update', id: 'a1', data: { name: 'Acme' } };
    const res = await post(route, { operations: [op] });
    expect(fail, 'the throwing engine call was never reached').toHaveBeenCalledTimes(1);
    return res;
  }

  it('the class, thrown by a create op: 409 RESOURCE_CONFLICT with details.candidates', async () => {
    const res = await refuse(new PackageScopedNameRefusedError(REFUSAL));
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({ error: REFUSAL.message, code: 'RESOURCE_CONFLICT', details: { candidates: CANDIDATES }, ...FAILED });
  });

  it('the class, thrown by an update op: the same answer', async () => {
    const res = await refuse(new PackageScopedNameRefusedError(REFUSAL), 'update');
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({ error: REFUSAL.message, code: 'RESOURCE_CONFLICT', details: { candidates: CANDIDATES }, ...FAILED });
  });

  it('a plain error of the class\'s shape: the same answer', async () => {
    const res = await refuse(shaped(CANDIDATES));
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({ error: REFUSAL.message, code: 'RESOURCE_CONFLICT', details: { candidates: CANDIDATES }, ...FAILED });
  });

  it('a holder of each of the four kinds is answered as it was thrown', async () => {
    const every = [
      { kind: 'package', packageId: 'com.acme.crm' },
      { kind: 'environment' },
      { kind: 'platform' },
      { kind: 'residual', ownerId: 'com.acme.stack' },
    ];
    const res = await refuse(shaped(every));
    expect(res.statusCode).toBe(409);
    expect(res.body.details).toEqual({ candidates: every });
  });

  for (const [name, candidates] of [
    ['a package holder with no packageId', [{ kind: 'package' }]],
    ['a bare string', ['com.acme.crm']],
    ['a kind that is no package-scoped holder', [{ kind: 'built-in' }]],
    ['one good holder beside a null', [{ kind: 'package', packageId: 'com.acme.crm' }, null]],
    ['a residual holder with a numeric ownerId', [{ kind: 'residual', ownerId: 7 }]],
  ] as const) {
    it(`a list holding ${name}: 409 RESOURCE_CONFLICT with no details`, async () => {
      const res = await refuse(shaped(candidates));
      expect(res.statusCode).toBe(409);
      expect(res.body).toEqual({ error: REFUSAL.message, code: 'RESOURCE_CONFLICT', ...FAILED });
    });
  }

  it('CONTROL: a RESOURCE_CONFLICT thrown with no refusal carries no details', async () => {
    const res = await refuse(Object.assign(new Error('The record is in conflict.'), { code: 'RESOURCE_CONFLICT', status: 409 }));
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({ error: 'The record is in conflict.', code: 'RESOURCE_CONFLICT', ...FAILED });
  });
});
