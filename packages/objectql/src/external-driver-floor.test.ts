// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#27277] The engine's floor over a plugin driver on an external datasource
 * (`external-driver-floor.ts`), driven through the real engine.
 *
 * The driver under test is the worst honest plugin driver: it pushes NOTHING
 * down — no filter, no sort — and only stops reading at the `limit` it is
 * sent, the way a remote API's page size does. Every read must still answer
 * exactly the rows the query asks for, or refuse.
 */

import { describe, it, expect } from 'vitest';
import type { IDataDriver } from '@objectstack/spec/contracts';
import { markFilterSubtreeProvenance } from '@objectstack/spec/data';
import { ObjectQL } from './engine';
import { EXTERNAL_ROW_CAP_CEILING } from '@objectstack/spec/data';
import {
  EXTERNAL_ROW_CAP, ExternalReadRefusedError, ExternalRowCapExceededError, ExternalWriteRefusedError,
  resolveExternalRowCap,
} from './external-driver-errors.js';
import { DatasourceUnavailableError } from './driver-connect-errors.js';
import { isExternalDriverFloor, needsExternalDriverFloor, unwrapExternalDriverFloor } from './external-driver-floor.js';

type Row = Record<string, unknown>;

interface RemoteDouble {
  driver: IDataDriver;
  /** Every query `find` received, as received. */
  sent: Row[];
}

/** A plugin driver over `rows` that applies no part of a query but its `limit`. */
function remoteDriver(name: string, rows: Row[], extra: Record<string, unknown> = {}): RemoteDouble {
  const sent: Row[] = [];
  const driver = {
    name,
    version: '0.0.1',
    supports: { transactionsUnsupported: true },
    async connect() {},
    async disconnect() {},
    async find(_object: string, query: Row = {}) {
      sent.push({ ...query });
      const page = rows.map((r) => ({ ...r }));
      return typeof query.limit === 'number' ? page.slice(0, query.limit) : page;
    },
    async findOne() { throw new Error('the floor answers findOne itself'); },
    async count() { throw new Error('the floor answers count itself'); },
    async aggregate() { throw new Error('the floor hides aggregate'); },
    async syncSchema() {},
    ...extra,
  } as unknown as IDataDriver;
  return { driver, sent };
}

const TREE_ROWS: Row[] = [
  { id: 'n1', kind: 'leaf', label: 'Echo', weight: 3 },
  { id: 'n2', kind: 'branch', label: 'Alpha', weight: 1 },
  { id: 'n3', kind: 'leaf', label: 'Charlie', weight: 2 },
  { id: 'n4', kind: 'leaf', label: 'Bravo', weight: null },
  { id: 'n5', kind: 'branch', label: 'Delta', weight: 5 },
  { id: 'n6', kind: 'leaf', label: 'Foxtrot', weight: 2 },
];

function makeEngine(opts: {
  rows?: Row[];
  driverId?: string;
  schemaMode?: 'managed' | 'external' | 'validate-only';
  extra?: Record<string, unknown>;
  order?: 'driver-first' | 'def-first';
  rowCap?: unknown;
} = {}) {
  const engine = new ObjectQL();
  const remote = remoteDriver('tree', opts.rows ?? TREE_ROWS, opts.extra);
  const def = {
    name: 'tree',
    driver: opts.driverId ?? 'spike_tree',
    schemaMode: opts.schemaMode ?? 'external',
    external: { allowWrites: true, ...(opts.rowCap !== undefined ? { rowCap: opts.rowCap as number } : {}) },
  };
  if (opts.order === 'def-first') {
    engine.registerDatasourceDef(def);
    engine.registerDriver(remote.driver);
  } else {
    engine.registerDriver(remote.driver);
    engine.registerDatasourceDef(def);
  }
  engine.registerApp({
    id: 'tree_pkg',
    name: 'Tree',
    objects: [{
      name: 'tree_node',
      datasource: 'tree',
      external: { remoteName: 'nodes', writable: true },
      fields: { kind: { type: 'text' }, label: { type: 'text' }, weight: { type: 'number' } },
    }],
  } as any);
  return { engine, remote };
}

const ids = (rows: Row[]) => rows.map((r) => r.id);

describe('[#27277] which datasources get the floor', () => {
  it('a non-managed datasource on a driver id that is not built in', () => {
    expect(needsExternalDriverFloor({ driver: 'spike_tree', schemaMode: 'external' })).toBe(true);
    expect(needsExternalDriverFloor({ driver: 'spike_tree', schemaMode: 'validate-only' })).toBe(true);
  });

  it('never a managed datasource, a built-in driver (federated SQL), or a def that names no driver', () => {
    expect(needsExternalDriverFloor({ driver: 'spike_tree', schemaMode: 'managed' })).toBe(false);
    expect(needsExternalDriverFloor({ driver: 'spike_tree' })).toBe(false);
    for (const builtin of ['memory', 'sqlite', 'postgres', 'mysql', 'mongodb', 'turso']) {
      expect(needsExternalDriverFloor({ driver: builtin, schemaMode: 'external' }), builtin).toBe(false);
    }
    expect(needsExternalDriverFloor({ schemaMode: 'external' })).toBe(false);
    expect(needsExternalDriverFloor(undefined)).toBe(false);
  });

  it('a built-in driver on an external datasource is the registered instance itself — zero change', () => {
    const { engine, remote } = makeEngine({ driverId: 'sqlite' });
    expect(engine.getDriverByName('tree')).toBe(remote.driver);
  });

  it('a managed datasource is the registered instance itself', () => {
    const { engine, remote } = makeEngine({ schemaMode: 'managed' });
    expect(engine.getDriverByName('tree')).toBe(remote.driver);
  });

  it('either registration order floors the driver, and a managed redefinition takes it back out', () => {
    for (const order of ['driver-first', 'def-first'] as const) {
      const { engine, remote } = makeEngine({ order });
      const held = engine.getDriverByName('tree')!;
      expect(isExternalDriverFloor(held), order).toBe(true);
      expect(unwrapExternalDriverFloor(held)).toBe(remote.driver);
      engine.registerDatasourceDef({ name: 'tree', driver: 'spike_tree', schemaMode: 'managed' });
      expect(engine.getDriverByName('tree'), order).toBe(remote.driver);
    }
  });
});

describe('[#27277] one instance', () => {
  it('every reader of the drivers map holds the same floored instance', () => {
    const { engine } = makeEngine();
    const held = engine.getDriverByName('tree')!;
    expect(isExternalDriverFloor(held)).toBe(true);
    expect(engine.datasource('tree')).toBe(held);
    expect((engine as any).getDriver('tree_node')).toBe(held);
    // Re-applying the def does not wrap twice.
    engine.registerDatasourceDef({ name: 'tree', driver: 'spike_tree', schemaMode: 'external' });
    expect(engine.getDriverByName('tree')).toBe(held);
  });

  it('re-registering the same driver is not a name collision with its floored instance', () => {
    const { engine, remote } = makeEngine();
    const held = engine.getDriverByName('tree');
    expect(() => engine.registerDriver(remote.driver)).not.toThrow();
    expect(engine.getDriverByName('tree')).toBe(held);
  });
});

describe('[#27277] reads: the engine applies the query', () => {
  it('a driver that pushes nothing down still answers the filtered, sorted, paged, projected rows', async () => {
    const { engine, remote } = makeEngine();
    const rows = await engine.find('tree_node', {
      where: { kind: 'leaf' },
      orderBy: [{ field: 'weight', order: 'asc' }],
      limit: 2,
      offset: 1,
      fields: ['label'],
    });
    // leaves by weight asc, nulls last: n3(2), n6(2), n1(3), n4(null) — page 2 of size 2 from offset 1
    expect(ids(rows)).toEqual(['n6', 'n1']);
    expect(rows.map((r) => r.label)).toEqual(['Foxtrot', 'Echo']);
    // The driver was sent the filter and sort it may push down, the cap, and nothing else.
    const query = remote.sent.at(-1)!;
    expect(query.where).toEqual({ kind: 'leaf' });
    expect(query.orderBy).toEqual([{ field: 'weight', order: 'asc' }]);
    expect(query.limit).toBe(EXTERNAL_ROW_CAP + 1);
    expect(query).not.toHaveProperty('offset');
    expect(query).not.toHaveProperty('fields');
  });

  it('findOne answers the first matching row under the requested order', async () => {
    const { engine } = makeEngine();
    const row = await engine.findOne('tree_node', { where: { kind: 'branch' }, orderBy: [{ field: 'label', order: 'desc' }] });
    expect(row?.id).toBe('n5');
    expect(await engine.findOne('tree_node', { where: { kind: 'none' } })).toBeNull();
  });

  it('count answers the number of matching rows', async () => {
    const { engine } = makeEngine();
    expect(await engine.count('tree_node', { where: { kind: 'leaf' } })).toBe(4);
    expect(await engine.count('tree_node')).toBe(TREE_ROWS.length);
  });

  it('aggregate is hidden, so the engine aggregates the floored rows in memory', async () => {
    const { engine } = makeEngine();
    expect('aggregate' in engine.getDriverByName('tree')!).toBe(false);
    const groups = await engine.aggregate('tree_node', {
      where: { kind: 'leaf' },
      groupBy: ['kind'],
      aggregations: [{ function: 'count', alias: 'n' }],
    });
    expect(groups).toEqual([{ kind: 'leaf', n: 4 }]);
  });

  it(`exactly ${EXTERNAL_ROW_CAP} rows is answered`, async () => {
    const rows = Array.from({ length: EXTERNAL_ROW_CAP }, (_, i) => ({ id: `r${i}`, kind: 'leaf' }));
    const { engine } = makeEngine({ rows });
    expect(await engine.count('tree_node')).toBe(EXTERNAL_ROW_CAP);
  });

  it(`more than ${EXTERNAL_ROW_CAP} rows is refused 422 with the prescription, on every read`, async () => {
    const rows = Array.from({ length: EXTERNAL_ROW_CAP + 5 }, (_, i) => ({ id: `r${i}`, kind: 'leaf' }));
    const { engine } = makeEngine({ rows });
    for (const read of [
      () => engine.find('tree_node', { limit: 5 }),
      () => engine.findOne('tree_node', { where: { kind: 'leaf' } }),
      () => engine.count('tree_node'),
    ]) {
      const err = await read().then(() => undefined, (e) => e);
      expect(err).toBeInstanceOf(ExternalRowCapExceededError);
      expect(err.code).toBe('EXTERNAL_ROW_CAP_EXCEEDED');
      expect(err.status).toBe(422);
      expect(err.message).toContain('Narrow the filter');
      // [ADR-0153] The remedy is sync-in; the retired DataSync is never named.
      expect(err.message).toContain('sync-in');
      expect(err.message).not.toContain('DataSync');
    }
  });

  it('[ADR-0153 D2] the refusal carries what the driver returned, on the error object only', async () => {
    const rows = Array.from({ length: EXTERNAL_ROW_CAP + 5 }, (_, i) => ({ id: `r${i}`, kind: 'leaf', weight: i }));
    const { engine } = makeEngine({ rows });
    const err = await engine.find('tree_node', { where: { kind: 'leaf' } }).then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(ExternalRowCapExceededError);
    // The floor asks for cap + 1 and the driver stopped there: that many came back.
    expect(err.returnedRowCount).toBe(EXTERNAL_ROW_CAP + 1);
    const weights = err.returnedValuesOf('weight');
    expect(weights).toHaveLength(EXTERNAL_ROW_CAP + 1);
    expect(weights.slice(0, 3)).toEqual([0, 1, 2]);
    expect(err.returnedValuesOf('no_such_field').every((v: unknown) => v === undefined)).toBe(true);
    // Never on the wire: not in details, not an own key, not in any serialization.
    expect(err.details).toEqual({ datasource: 'tree', object: 'tree_node', cap: EXTERNAL_ROW_CAP });
    expect(Object.keys(err)).not.toContain('returned');
    const serialized = JSON.stringify({ ...err, message: err.message });
    expect(serialized).not.toContain('r0');
    expect(serialized).not.toContain('weight');
    // A copy: mutating the answer does not reach the rows.
    weights[0] = 'mutated';
    expect(err.returnedValuesOf('weight')[0]).toBe(0);
  });

  it('[ADR-0153 D2] a refusal built without rows reports none returned', () => {
    const err = new ExternalRowCapExceededError('tree', 'tree_node', 10);
    expect(err.returnedRowCount).toBe(0);
    expect(err.returnedValuesOf('weight')).toEqual([]);
  });

  it('a read the remote fails is ERR_DATASOURCE_UNAVAILABLE / 503, the cause logged and never in the message', async () => {
    const { engine } = makeEngine({
      extra: { async find() { throw new Error('ECONNRESET talking to tree.internal:8443'); } },
    });
    const err = await engine.find('tree_node', {}).then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(DatasourceUnavailableError);
    expect(err.code).toBe('ERR_DATASOURCE_UNAVAILABLE');
    expect(err.kind).toBe('remote');
    expect(err.message).not.toContain('tree.internal');
  });
});

describe('[#29762] the datasource\'s external.rowCap', () => {
  const leaves = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, kind: 'leaf' }));

  it('is the cap the floor sends and enforces, on every read', async () => {
    const { engine, remote } = makeEngine({ rows: leaves(2500), rowCap: 2500 });
    expect(await engine.count('tree_node')).toBe(2500);
    expect(remote.sent.at(-1)!.limit).toBe(2501);
    const page = await engine.find('tree_node', { orderBy: [{ field: 'id', order: 'asc' }], limit: 3, offset: 2000 });
    expect(page).toHaveLength(3);
  });

  it('one row past it is refused 422, the refusal naming the cap and the key', async () => {
    const { engine } = makeEngine({ rows: leaves(2501), rowCap: 2500 });
    const err = await engine.find('tree_node', { limit: 5 }).then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(ExternalRowCapExceededError);
    expect(err.code).toBe('EXTERNAL_ROW_CAP_EXCEEDED');
    expect(err.status).toBe(422);
    expect(err.details).toEqual({ datasource: 'tree', object: 'tree_node', cap: 2500 });
    expect(err.message).toContain('external.rowCap');
  });

  it('a cap below the default is honoured too', async () => {
    const { engine, remote } = makeEngine({ rows: leaves(11), rowCap: 10 });
    const err = await engine.count('tree_node').then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(ExternalRowCapExceededError);
    expect(remote.sent.at(-1)!.limit).toBe(11);
  });

  it('a redefinition applies to the next read without re-wrapping the driver', async () => {
    const { engine, remote } = makeEngine({ rows: leaves(1500) });
    const held = engine.getDriverByName('tree');
    const before = await engine.count('tree_node').then(() => undefined, (e) => e);
    expect(before).toBeInstanceOf(ExternalRowCapExceededError);
    engine.registerDatasourceDef({ name: 'tree', driver: 'spike_tree', schemaMode: 'external', external: { rowCap: 2000 } });
    expect(engine.getDriverByName('tree')).toBe(held);
    expect(await engine.count('tree_node')).toBe(1500);
    expect(remote.sent.at(-1)!.limit).toBe(2001);
  });

  it('a def that reached the engine unparsed: above the ceiling is held at it, anything else is the default', () => {
    expect(resolveExternalRowCap(undefined)).toBe(EXTERNAL_ROW_CAP);
    expect(resolveExternalRowCap(5000)).toBe(5000);
    expect(resolveExternalRowCap(EXTERNAL_ROW_CAP_CEILING)).toBe(EXTERNAL_ROW_CAP_CEILING);
    expect(resolveExternalRowCap(EXTERNAL_ROW_CAP_CEILING + 1)).toBe(EXTERNAL_ROW_CAP_CEILING);
    for (const bad of [0, -5, 1.5, Number.NaN, '5000', null]) {
      expect(resolveExternalRowCap(bad), String(bad)).toBe(EXTERNAL_ROW_CAP);
    }
  });

  it('a written value the engine cannot honour is logged once per value, naming the datasource, the value and the cap used', async () => {
    const run = async (rowCap: unknown) => {
      const { engine } = makeEngine({ rows: leaves(3), rowCap });
      const warned: Array<Record<string, unknown> | undefined> = [];
      (engine as unknown as { logger: { warn: (m: string, meta?: Record<string, unknown>) => void } }).logger.warn =
        (_m, meta) => { if (meta && 'rowCapWritten' in meta) warned.push(meta); };
      for (let i = 0; i < 3; i++) await engine.count('tree_node');
      return warned;
    };
    expect(await run(50_000)).toEqual([{ datasource: 'tree', rowCapWritten: 50_000, rowCapUsed: EXTERNAL_ROW_CAP_CEILING }]);
    expect(await run('5000')).toEqual([{ datasource: 'tree', rowCapWritten: '5000', rowCapUsed: EXTERNAL_ROW_CAP }]);
    expect(await run(5000)).toEqual([]);
    expect(await run(undefined)).toEqual([]);
  });

  it('at the ceiling the refusal offers no higher cap', async () => {
    const err = new ExternalRowCapExceededError('tree', 'tree_node', EXTERNAL_ROW_CAP_CEILING);
    expect(err.message).not.toContain('external.rowCap');
    expect(err.message).toContain('Narrow the filter');
  });
});

describe('[#27471] a read the driver refuses with a request-shaped 4xx is 400', () => {
  const refusingRead = (error: unknown) => makeEngine({ extra: { async find() { throw error; } } });
  /** The virtual-objects guide's `refuse()`: a by-name refusal carrying the status the floor reads. */
  const refuse = (what: string) =>
    Object.assign(new Error(`tree driver: the remote cannot run ${what}`), { status: 400 });
  /** A `where` a merge boundary vouched for as the caller's own. */
  const authored = <T>(where: T): T => markFilterSubtreeProvenance(where, 'author');

  it('the guide\'s refuse() answers INVALID_QUERY / 400 naming what the remote cannot run, on every read', async () => {
    const { engine } = refusingRead(refuse('the operator $gte on \'weight\''));
    for (const read of [
      () => engine.find('tree_node', { where: authored({ weight: { $gte: 2 } }) }),
      () => engine.findOne('tree_node', { where: authored({ weight: { $gte: 2 } }) }),
      () => engine.count('tree_node', { where: authored({ weight: { $gte: 2 } }) }),
    ]) {
      const err = await read().then(() => undefined, (e) => e);
      expect(err).toBeInstanceOf(ExternalReadRefusedError);
      expect(err.code).toBe('INVALID_QUERY');
      expect(err.status).toBe(400);
      expect(err.message).toContain("the remote cannot run the operator $gte on 'weight'");
      expect(err.details).toEqual({ datasource: 'tree', object: 'tree_node', operation: 'find', remoteStatus: 400 });
    }
  });

  for (const status of [400, 404, 422]) {
    it(`${status} (as \`status\` or \`statusCode\`) is 400 carrying the driver's message`, async () => {
      for (const key of ['status', 'statusCode']) {
        const { engine } = refusingRead(Object.assign(new Error(`remote said ${status}`), { [key]: status }));
        const err = await engine.find('tree_node', {}).then(() => undefined, (e) => e);
        expect(err).toBeInstanceOf(ExternalReadRefusedError);
        expect(err.code).toBe('INVALID_QUERY');
        expect(err.status).toBe(400);
        expect(err.message).toContain(`remote said ${status}`);
        expect(err.details.remoteStatus).toBe(status);
      }
    });
  }

  it('a registered code the driver declared is kept (ADR-0112), and remoteCode names it', async () => {
    const { engine } = refusingRead(
      Object.assign(new Error('tree driver: $regex is not a filter'), { status: 400, code: 'INVALID_FILTER' }),
    );
    const err = await engine.find('tree_node', {}).then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(ExternalReadRefusedError);
    expect(err.code).toBe('INVALID_FILTER');
    expect(err.status).toBe(400);
    expect(err.details.remoteCode).toBe('INVALID_FILTER');
  });

  it('a code that is not registered answers INVALID_QUERY, and remoteCode still names it', async () => {
    const { engine } = refusingRead(
      Object.assign(new Error('tree driver: no such filter'), { status: 400, code: 'TREE_BAD_FILTER' }),
    );
    const err = await engine.find('tree_node', {}).then(() => undefined, (e) => e);
    expect(err.code).toBe('INVALID_QUERY');
    expect(err.details.remoteCode).toBe('TREE_BAD_FILTER');
  });

  it('a where no boundary vouched for is refused 400 with its reason withheld and logged', async () => {
    const warned: Array<Record<string, unknown> | undefined> = [];
    const { engine } = refusingRead(refuse("a filter on 'region' with comparand EMEA"));
    (engine as unknown as { logger: { warn: (m: string, meta?: Record<string, unknown>) => void } }).logger.warn =
      (_m, meta) => { warned.push(meta); };
    const err = await engine.find('tree_node', { where: { kind: 'leaf' } }).then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(ExternalReadRefusedError);
    expect(err.status).toBe(400);
    expect(err.message).not.toContain('EMEA');
    expect(err.message).toContain('server log');
    expect(warned.some((meta) => String(meta?.error).includes('EMEA'))).toBe(true);
  });

  it('a policy arm under an author root withholds the reason (#7929 fail-closed)', async () => {
    // The filter names a DECLARED column: an undeclared name is refused by the
    // engine up front (the data door's answer), before the external driver is
    // reached, so it could not exercise the driver's fail-closed path. What is
    // under test is reason-withholding when a policy-marked subtree is refused.
    const { engine } = refusingRead(refuse("a filter on 'label' with comparand EMEA"));
    const where = authored({
      $and: [authored({ kind: 'leaf' }), markFilterSubtreeProvenance({ label: 'EMEA' }, 'policy')],
    });
    const err = await engine.find('tree_node', { where }).then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(ExternalReadRefusedError);
    expect(err.status).toBe(400);
    expect(err.message).not.toContain('EMEA');
    expect(err.details.remoteStatus).toBe(400);
  });

  for (const status of [401, 403, 407, 429, 500, 502, 503, 409, 412]) {
    it(`${status} stays ERR_DATASOURCE_UNAVAILABLE / 503, its text withheld`, async () => {
      const { engine } = refusingRead(Object.assign(new Error('token sk_live_FAKE_123 rejected'), { status }));
      const err = await engine.find('tree_node', {}).then(() => undefined, (e) => e);
      expect(err).toBeInstanceOf(DatasourceUnavailableError);
      expect(err.code).toBe('ERR_DATASOURCE_UNAVAILABLE');
      expect(err.kind).toBe('remote');
      expect(err.message).not.toContain('sk_live_FAKE_123');
    });
  }

  it('a throw that declares no status stays ERR_DATASOURCE_UNAVAILABLE / 503, its text withheld', async () => {
    const { engine } = refusingRead(new Error('tree driver: the remote cannot run the combinator $or'));
    const err = await engine.find('tree_node', {}).then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(DatasourceUnavailableError);
    expect(err.message).not.toContain('$or');
  });
});

describe('[#27277] writes pass through; a remote refusal is 422', () => {
  it('a write the remote accepts is the remote\'s answer', async () => {
    const { engine } = makeEngine({
      extra: { async create(_o: string, data: Row) { return { id: 'n9', ...data }; } },
    });
    const row = await engine.insert('tree_node', { kind: 'leaf', label: 'Golf' });
    expect(row).toMatchObject({ id: 'n9', label: 'Golf' });
  });

  it('a 4xx from the remote is EXTERNAL_WRITE_REFUSED / 422 carrying the remote\'s message and status', async () => {
    const { engine } = makeEngine({
      extra: {
        async create() {
          throw Object.assign(new Error('label must be unique within a parent'), { status: 409 });
        },
      },
    });
    const err = await engine.insert('tree_node', { kind: 'leaf', label: 'Echo' }).then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(ExternalWriteRefusedError);
    expect(err.code).toBe('EXTERNAL_WRITE_REFUSED');
    expect(err.status).toBe(422);
    expect(err.message).toContain('label must be unique within a parent');
    expect(err.details).toMatchObject({ datasource: 'tree', object: 'tree_node', operation: 'create', remoteStatus: 409 });
  });

  it('a write failure with no 4xx status is ERR_DATASOURCE_UNAVAILABLE / 503', async () => {
    const { engine } = makeEngine({
      extra: { async create() { throw Object.assign(new Error('upstream exploded'), { statusCode: 502 }); } },
    });
    const err = await engine.insert('tree_node', { kind: 'leaf' }).then(() => undefined, (e) => e);
    expect(err).toBeInstanceOf(DatasourceUnavailableError);
    expect(err.message).not.toContain('upstream exploded');
  });
});

describe('[#27277] only a request-shaped 4xx is a refusal of the write', () => {
  const refusing = (status: number, message: string) => makeEngine({
    extra: { async create() { throw Object.assign(new Error(message), { status }); } },
  });

  for (const status of [400, 404, 409, 412, 422]) {
    it(`${status} is EXTERNAL_WRITE_REFUSED / 422`, async () => {
      const { engine } = refusing(status, `remote said ${status}`);
      const err = await engine.insert('tree_node', { kind: 'leaf' }).then(() => undefined, (e) => e);
      expect(err).toBeInstanceOf(ExternalWriteRefusedError);
      expect(err.details.remoteStatus).toBe(status);
    });
  }

  for (const status of [401, 403, 407, 429]) {
    it(`${status} (a credential or rate-limit condition) is ERR_DATASOURCE_UNAVAILABLE / 503, its text withheld`, async () => {
      const { engine } = refusing(status, 'token sk_live_FAKE_123 expired');
      const err = await engine.insert('tree_node', { kind: 'leaf' }).then(() => undefined, (e) => e);
      expect(err).toBeInstanceOf(DatasourceUnavailableError);
      expect(err.code).toBe('ERR_DATASOURCE_UNAVAILABLE');
      expect(err.kind).toBe('remote');
      expect(err.message).not.toContain('sk_live_FAKE_123');
    });
  }
});

describe('[#27277] predicate writes are not offered: every write reaches the driver by id', () => {
  const predicateDouble = () => {
    const writes: Row[] = [];
    const { engine, remote } = makeEngine({
      extra: {
        async update(_o: string, id: string, data: Row) { writes.push({ via: 'update', id }); return { id, ...data }; },
        async updateMany() { writes.push({ via: 'updateMany' }); return 99; },
        async deleteMany() { writes.push({ via: 'deleteMany' }); return 99; },
      },
    });
    return { engine, remote, writes };
  };

  it('updateMany and deleteMany are hidden on the floored instance', () => {
    const { engine, remote } = predicateDouble();
    const held = engine.getDriverByName('tree')!;
    expect('updateMany' in held).toBe(false);
    expect('deleteMany' in held).toBe(false);
    expect(held.updateMany).toBeUndefined();
    expect(held.deleteMany).toBeUndefined();
    expect(typeof (remote.driver as any).updateMany).toBe('function');
  });

  it('a by-id write under a precondition (ADR-0142 D4) takes the by-id path, not updateMany', async () => {
    const { engine, writes } = predicateDouble();
    await (engine as any).updateByIdExpecting(
      engine.getDriverByName('tree'), 'tree_node', 'n1', { label: 'Echo 2' }, { label: 'Echo' }, {},
    );
    expect(writes).toEqual([{ via: 'update', id: 'n1' }]);
  });

  it('a multi-row predicate update is refused, and the driver writes nothing', async () => {
    const { engine, writes } = predicateDouble();
    const err = await engine.update('tree_node', { label: 'x' }, { where: { kind: 'leaf' }, multi: true })
      .then(() => undefined, (e) => e);
    // A named refusal with its prescription, not the generic "requires an ID
    // or options.multi=true" this caller already satisfied.
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain("Datasource 'tree' is served by a plugin driver");
    expect(err.message).toContain('multi-row predicate update');
    expect(err.message).toContain('update each record by id');
    expect(err.message).not.toContain('options.multi=true');
    expect(writes).toEqual([]);
  });

  it('a multi-row predicate delete is refused, and the driver writes nothing', async () => {
    const { engine, writes } = predicateDouble();
    const err = await engine.delete('tree_node', { where: { kind: 'leaf' }, multi: true })
      .then(() => undefined, (e) => e);
    // A named refusal with its prescription, not the generic "requires an ID
    // or options.multi=true" this caller already satisfied.
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain("Datasource 'tree' is served by a plugin driver");
    expect(err.message).toContain('multi-row predicate delete');
    expect(err.message).toContain('delete each record by id');
    expect(err.message).not.toContain('options.multi=true');
    expect(writes).toEqual([]);
  });
});

describe('[#27277] a re-registration that names no driver keeps the floor', () => {
  it('a caller registering only the write-gate facts: def with driver, driver, then a def without driver', async () => {
    const engine = new ObjectQL();
    const remote = remoteDriver('tree', TREE_ROWS);
    engine.registerDatasourceDef({ name: 'tree', driver: 'spike_tree', schemaMode: 'external', external: { allowWrites: true } });
    engine.registerDriver(remote.driver);
    // A caller that registers only the write-gate facts (`schemaMode` and
    // `external`) and names no `driver`. The datasource-connection service is
    // not that caller: it names `driver` on every registration (the [#27666]
    // block below).
    engine.registerDatasourceDef({ name: 'tree', schemaMode: 'external', external: { allowWrites: true } });
    engine.registerApp({
      id: 'tree_pkg',
      name: 'Tree',
      objects: [{
        name: 'tree_node',
        datasource: 'tree',
        external: { remoteName: 'nodes', writable: true },
        fields: { kind: { type: 'text' }, label: { type: 'text' }, weight: { type: 'number' } },
      }],
    } as any);
    const held = engine.getDriverByName('tree')!;
    expect(isExternalDriverFloor(held)).toBe(true);
    expect(unwrapExternalDriverFloor(held)).toBe(remote.driver);
    // The where-ignoring driver still answers only the matching rows.
    expect(ids(await engine.find('tree_node', { where: { kind: 'branch' } }))).toEqual(['n2', 'n5']);
  });
});

describe('[#27666] the datasource-connection service\'s registrations floor a plugin driver, and a reconnect keeps it', () => {
  const TREE_PKG = {
    id: 'tree_pkg',
    name: 'Tree',
    objects: [{
      name: 'tree_node',
      datasource: 'tree',
      external: { remoteName: 'nodes', writable: true },
      fields: { kind: { type: 'text' }, label: { type: 'text' }, weight: { type: 'number' } },
    }],
  };
  /** What `DatasourceConnectionService.connect` registers after `registerDriver`: the def WITH its driver id. */
  const connectDef = (driver: string) => ({ name: 'tree', driver, schemaMode: 'external', external: { allowWrites: true } });

  it('a runtime-origin datasource (no manifest def): driver, then the connect def naming the driver id', async () => {
    const engine = new ObjectQL();
    const remote = remoteDriver('tree', TREE_ROWS);
    engine.registerDriver(remote.driver);
    engine.registerDatasourceDef(connectDef('spike_tree'));
    engine.registerApp(TREE_PKG as any);
    const held = engine.getDriverByName('tree')!;
    expect(isExternalDriverFloor(held)).toBe(true);
    expect(unwrapExternalDriverFloor(held)).toBe(remote.driver);
    expect(ids(await engine.find('tree_node', { where: { kind: 'branch' } }))).toEqual(['n2', 'n5']);
  });

  it('a reconnect (unregisterDriver, then the connect sequence) is still floored', async () => {
    const engine = new ObjectQL();
    const first = remoteDriver('tree', TREE_ROWS);
    engine.registerDriver(first.driver);
    engine.registerDatasourceDef(connectDef('spike_tree'));
    engine.registerApp(TREE_PKG as any);
    expect(isExternalDriverFloor(engine.getDriverByName('tree')!)).toBe(true);

    // `reconnect`: the eviction door drops the driver AND the stored def …
    expect(engine.unregisterDriver('tree')).toBe(true);
    expect(engine.getDriverByName('tree')).toBeUndefined();
    // … then `connect` registers the rebuilt pool and the def again, driver id included.
    const rebuilt = remoteDriver('tree', TREE_ROWS);
    engine.registerDriver(rebuilt.driver);
    engine.registerDatasourceDef(connectDef('spike_tree'));

    const held = engine.getDriverByName('tree')!;
    expect(isExternalDriverFloor(held)).toBe(true);
    expect(unwrapExternalDriverFloor(held)).toBe(rebuilt.driver);
    expect(ids(await engine.find('tree_node', { where: { kind: 'branch' } }))).toEqual(['n2', 'n5']);
    expect(rebuilt.sent).toHaveLength(1);
  });

  it('the failed-rebuild restore (unregisterDriver, then the OLD pool and its def back) is still floored', async () => {
    const engine = new ObjectQL();
    const old = remoteDriver('tree', TREE_ROWS);
    engine.registerDriver(old.driver);
    engine.registerDatasourceDef(connectDef('spike_tree'));
    engine.registerApp(TREE_PKG as any);

    engine.unregisterDriver('tree');
    // `restoreOldPool`: the kept driver instance and the def it was serving under, `previous.driver` included.
    engine.registerDriver(old.driver, false);
    engine.registerDatasourceDef(connectDef('spike_tree'));

    const held = engine.getDriverByName('tree')!;
    expect(isExternalDriverFloor(held)).toBe(true);
    expect(unwrapExternalDriverFloor(held)).toBe(old.driver);
    expect(ids(await engine.find('tree_node', { where: { kind: 'branch' } }))).toEqual(['n2', 'n5']);
  });

  it('control: after the eviction a re-registration that names no driver has nothing to keep, and the where-ignoring driver answers every row', async () => {
    // The defect's mechanism, pinned so the positive cases above are known to
    // depend on the driver id reaching `registerDatasourceDef`: the engine's
    // "keep the stored id" only keeps what the eviction left, which is nothing.
    const engine = new ObjectQL();
    const first = remoteDriver('tree', TREE_ROWS);
    engine.registerDriver(first.driver);
    engine.registerDatasourceDef(connectDef('spike_tree'));
    engine.registerApp(TREE_PKG as any);
    engine.unregisterDriver('tree');
    const rebuilt = remoteDriver('tree', TREE_ROWS);
    engine.registerDriver(rebuilt.driver);
    engine.registerDatasourceDef({ name: 'tree', schemaMode: 'external', external: { allowWrites: true } });
    expect(engine.getDriverByName('tree')).toBe(rebuilt.driver);
    expect(ids(await engine.find('tree_node', { where: { kind: 'branch' } }))).toHaveLength(TREE_ROWS.length);
  });

  it('a built-in driver through the same connect and reconnect sequences stays the registered instance itself', () => {
    const engine = new ObjectQL();
    const first = remoteDriver('tree', TREE_ROWS);
    engine.registerDriver(first.driver);
    engine.registerDatasourceDef(connectDef('sqlite'));
    engine.registerApp(TREE_PKG as any);
    expect(engine.getDriverByName('tree')).toBe(first.driver);
    engine.unregisterDriver('tree');
    const rebuilt = remoteDriver('tree', TREE_ROWS);
    engine.registerDriver(rebuilt.driver);
    engine.registerDatasourceDef(connectDef('sqlite'));
    expect(engine.getDriverByName('tree')).toBe(rebuilt.driver);
  });
});

describe('[#27727] listDatasourceDefs answers the stored driver id, the key the floor is decided on', () => {
  it('answers the id a registration named, and the id a later registration without one kept', () => {
    const engine = new ObjectQL();
    engine.registerDatasourceDef({ name: 'tree', driver: 'spike_tree', schemaMode: 'external', external: { allowWrites: true } });
    expect(engine.listDatasourceDefs()).toEqual([
      { name: 'tree', driver: 'spike_tree', schemaMode: 'external', external: { allowWrites: true } },
    ]);
    engine.registerDatasourceDef({ name: 'tree', schemaMode: 'external', external: { allowWrites: false } });
    expect(engine.listDatasourceDefs()).toEqual([
      { name: 'tree', driver: 'spike_tree', schemaMode: 'external', external: { allowWrites: false } },
    ]);
  });

  it('answers the id a package manifest declared', () => {
    const engine = new ObjectQL();
    engine.registerApp({
      id: 'tree_pkg',
      name: 'Tree',
      datasources: [{ name: 'tree', driver: 'spike_tree', schemaMode: 'external', external: { allowWrites: true } }],
    } as any);
    expect(engine.listDatasourceDefs().find((d) => d.name === 'tree')?.driver).toBe('spike_tree');
  });

  it('a definition that never named a driver is listed without the key, never as built in', () => {
    const engine = new ObjectQL();
    engine.registerDatasourceDef({ name: 'bare', schemaMode: 'external' });
    expect(engine.listDatasourceDefs()).toEqual([{ name: 'bare', schemaMode: 'external' }]);
  });
});

describe('[#32252] a combinator operand that is not a filter node is refused in where\'s words, before the driver is asked', () => {
  // Before, measured through `engine.find` / `findOne` / `count` on this
  // harness: every row below ANSWERED after the driver was read. The floor's
  // walker read a condition array's index positions as columns (no row), a
  // `null` element as no constraint (every row), a string `$not` operand as
  // nothing to negate (no row), and a non-list `$and` as a one-element list.
  // driver-sql, driver-memory and driver-mongodb refuse each in `where`
  // INVALID_FILTER / 400; the floor now runs the same shape gate
  // (`assertFilterNodeShapes`) in `assertDriverWhereEvaluableInMemory`, ahead
  // of the remote read.
  //
  // name · where · the first sentence of the refusal
  const NODE_REFUSED: ReadonlyArray<readonly [string, () => unknown, string]> = [
    ['a condition array as a $and element', () => ({ $and: [[{ kind: 'leaf' }]] }),
      'Filter node at where.$and[0] is a array ([{"kind":"leaf"}]), not a filter condition object.'],
    ['null as a $or element', () => ({ $or: [null] }),
      'Filter node at where.$or[0] is a null (null), not a filter condition object.'],
    ['a string as the $not operand', () => ({ $not: 'leaf' }),
      'Filter node at where.$not is a string ("leaf"), not a filter condition object.'],
    ['a $and operand that is not a list', () => ({ $and: { kind: 'leaf' } }),
      'Filter combinator "$and" at where.$and requires an array of filter conditions, but received a object ({"kind":"leaf"}).'],
    ['a condition array two combinators deep', () => ({ $or: [{ kind: 'branch' }, { $and: [[{ kind: 'leaf' }]] }] }),
      'Filter node at where.$or[1].$and[0] is a array ([{"kind":"leaf"}]), not a filter condition object.'],
  ];

  const refusalOf = async (read: () => Promise<unknown>) => {
    const err = await read().then(() => undefined, (e) => e);
    expect(err, 'expected a refusal, but the read answered').toBeInstanceOf(Error);
    return err as Error & { code?: string; status?: number };
  };

  for (const [name, where, head] of NODE_REFUSED) {
    it(`${name}: INVALID_FILTER / 400 on find, findOne and count, and the driver is never read`, async () => {
      const { engine, remote } = makeEngine();
      for (const read of [
        () => engine.find('tree_node', { where: where() as never }),
        () => engine.findOne('tree_node', { where: where() as never }),
        () => engine.count('tree_node', { where: where() as never }),
      ]) {
        const err = await refusalOf(read);
        expect(err.code, err.message).toBe('INVALID_FILTER');
        expect(err.status).toBe(400);
        expect(err.message.startsWith(`${head} `), err.message).toBe(true);
      }
      expect(remote.sent).toEqual([]);
    });
  }

  // An in-process `where` root that is a class instance is admitted by the
  // engine (`isWhereFilterObject`: its tag is `[object Object]`) and read by
  // the floor's walker by its own keys, so it is walked like a literal root.
  class FilterBox {
    constructor(props: Record<string, unknown>) { Object.assign(this, props); }
  }

  it('a class-instance root carrying a condition-array element is refused like a literal one', async () => {
    const { engine, remote } = makeEngine();
    const err = await refusalOf(() => engine.find('tree_node', { where: new FilterBox({ $and: [[{ kind: 'leaf' }]] }) as never }));
    expect(err.code).toBe('INVALID_FILTER');
    expect(err.status).toBe(400);
    expect(err.message.startsWith('Filter node at where.$and[0] is a array ([{"kind":"leaf"}]), not a filter condition object. '), err.message).toBe(true);
    expect(remote.sent).toEqual([]);
  });

  // CONTROL — the object forms answer exactly as before.
  const OBJECT_FORM: ReadonlyArray<readonly [string, () => unknown, string[]]> = [
    ['$and of nodes', () => ({ $and: [{ kind: 'leaf' }, { weight: { $gt: 2 } }] }), ['n1']],
    ['$or of nodes', () => ({ $or: [{ kind: 'branch' }, { label: 'Echo' }] }), ['n1', 'n2', 'n5']],
    ['$not of a node', () => ({ $not: { kind: 'leaf' } }), ['n2', 'n5']],
    ['a null-prototype $and element', () => ({ $and: [Object.assign(Object.create(null), { kind: 'branch' })] }), ['n2', 'n5']],
    ['the empty $and (TRUE)', () => ({ $and: [] }), ['n1', 'n2', 'n3', 'n4', 'n5', 'n6']],
    ['a class-instance root carrying a valid filter', () => new FilterBox({ $or: [{ kind: 'branch' }, { label: 'Echo' }] }), ['n1', 'n2', 'n5']],
  ];

  for (const [name, where, expected] of OBJECT_FORM) {
    it(`${name} answers [${expected.join(', ')}], as before`, async () => {
      const { engine } = makeEngine();
      expect(ids(await engine.find('tree_node', { where: where() as never })).sort()).toEqual(expected);
      expect(await engine.count('tree_node', { where: where() as never })).toBe(expected.length);
    });
  }
});
