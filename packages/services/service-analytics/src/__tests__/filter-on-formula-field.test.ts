// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44367] A dataset filter that names a `formula` field is refused
 * `INVALID_FIELD` / 400 with the engine's reason, on the native strategy, the
 * ObjectQL strategy and the draft preview, on real SQLite.
 *
 * A formula is computed on read and has no column. Before, the native strategy
 * wrote it into the statement (`DATABASE_ERROR` / 500, or no rows on a SQLite
 * that reads an unknown quoted name as text), and the draft preview answered no
 * rows or a total of `0`. The ObjectQL strategy alone was refused, by the
 * engine.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { cel } from '@objectstack/spec';
import { DatasetSchema } from '@objectstack/spec/ui';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const BALANCE = 'os44367_balance';
const BATCH = 'os44367_batch';

const ROWS = [
  { id: 's1', name: 's1', batch: 'b1', on_hand: 3 },
  { id: 's2', name: 's2', batch: 'b2', on_hand: 4 },
];
const SOON = { $lte: '2027-02-01' };

/** The HotERP shape: a dimension on the batch's date, named like the balance's formula unless `dimension` renames it. */
const dataset = ({ dimension = 'expires_on', filter, measureFilter }: {
  dimension?: string; filter?: unknown; measureFilter?: unknown;
} = {}) => DatasetSchema.parse({
  name: 'os44367_stock',
  label: 'Stock',
  object: BALANCE,
  include: ['batch'],
  dimensions: [
    { name: dimension, field: 'batch.expires_on', type: 'date' },
    { name: 'batch_name', field: 'batch.name', type: 'string' },
    { name: 'name', field: 'name', type: 'string' },
  ],
  measures: [
    { name: 'total', field: 'on_hand', aggregate: 'sum', ...(measureFilter ? { filter: measureFilter } : {}) },
    { name: 'lines', aggregate: 'count' },
  ],
  ...(filter ? { filter } : {}),
});

type Face = 'native' | 'objectql' | 'preview';
const FACES: readonly Face[] = ['native', 'objectql', 'preview'];
type Selection = { dimensions?: string[]; measures: string[]; runtimeFilter?: unknown };
type Refusal = Error & {
  code?: string; status?: number; param?: string; field?: string; object?: string; member?: string; cube?: string;
};

const quiet = { debug() {}, info() {}, warn() {}, error() {}, trace() {}, fatal() {}, child() { return quiet; } };

const pendingSeedProtocol = {
  getMetaItems: async () => [{ name: 'os44367_seed', object: BALANCE }],
  getMetaItem: async () => ({ item: { records: ROWS } }),
};

describe('[#44367] a filter on a formula field', () => {
  let engine: ObjectQL;
  const services: Partial<Record<'native' | 'objectql', AnalyticsService>> = {};

  const ask = (face: Face, ds: ReturnType<typeof dataset>, selection: Selection) =>
    services[face === 'preview' ? 'objectql' : face]!.queryDataset(
      ds,
      selection as never,
      undefined,
      face === 'preview' ? { previewDrafts: true } : undefined,
    );

  const refusal = (p: Promise<unknown>): Promise<Refusal> =>
    p.then<never, Refusal>((r) => { throw new Error(`expected a refusal, answered ${JSON.stringify(r)}`); }, (e) => e as Refusal);

  /** One refusal with one message on every face in `faces`. */
  const refusedAlike = async (
    ds: ReturnType<typeof dataset>,
    selection: Selection,
    { member, field = member, object = BALANCE }: { member: string; field?: string; object?: string },
    faces: readonly Face[] = FACES,
  ): Promise<string> => {
    const refusals = await Promise.all(faces.map((face) => refusal(ask(face, ds, selection))));
    for (const [i, err] of refusals.entries()) {
      expect(err, `${faces[i]}: ${err.message}`).toMatchObject({
        code: 'INVALID_FIELD', status: 400, param: 'where', member, field, object, cube: ds.name,
      });
      expect(err.message, faces[i]).toBe(refusals[0].message);
    }
    expect(refusals[0].message).toContain(
      `filters on '${field}', a virtual formula field on '${object}' — a formula value is computed on read, ` +
      'so no driver materialises a column to filter on',
    );
    expect(refusals[0].message).not.toContain('__object_field');
    return refusals[0].message;
  };

  beforeAll(async () => {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as never);
    engine = new ObjectQL({ logger: quiet } as never);
    engine.registerDriver(driver as never, true);
    await engine.init();
    engine.registry.registerObject({
      name: BATCH,
      label: 'Batch',
      fields: {
        name: { name: 'name', type: 'text' },
        expires_on: { name: 'expires_on', type: 'date' },
        title: { name: 'title', type: 'formula', returnType: 'text', expression: cel`record.name` },
      },
    } as never);
    engine.registry.registerObject({
      name: BALANCE,
      label: 'Stock balance',
      fields: {
        name: { name: 'name', type: 'text' },
        batch: { name: 'batch', type: 'lookup', reference: BATCH },
        on_hand: { name: 'on_hand', type: 'number' },
        expires_on: { name: 'expires_on', type: 'formula', returnType: 'date', expression: cel`record.batch.expires_on` },
      },
    } as never);
    await engine.syncSchemas();
    await installDefaultOrganization(engine as never);
    await engine.insert(BATCH, { id: 'b1', name: 'a', expires_on: '2027-01-05' } as never);
    await engine.insert(BATCH, { id: 'b2', name: 'b', expires_on: '2027-06-05' } as never);
    for (const row of ROWS) await engine.insert(BALANCE, { ...row } as never);

    for (const face of ['native', 'objectql'] as const) {
      const registered: Record<string, unknown> = {};
      const provided: Record<string, unknown> = { data: engine, protocol: pendingSeedProtocol };
      await new AnalyticsServicePlugin({
        queryCapabilities: () => ({ nativeSql: face === 'native', objectqlAggregate: true, inMemory: false }),
      } as never).init({
        getService: (name: string) => provided[name] ?? registered[name],
        registerService: (name: string, svc: unknown) => { registered[name] = svc; },
        replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
        hook: () => {},
        logger: quiet,
      } as never);
      services[face] = registered.analytics as AnalyticsService;
    }
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  const POSITIONS = [
    ["the selection's runtimeFilter", {}, { runtimeFilter: { expires_on: SOON } }],
    ["the dataset's own filter", { filter: { expires_on: SOON } }, {}],
    ["a measure's filter", { measureFilter: { expires_on: SOON } }, {}],
  ] as const;

  for (const [position, shape, extra] of POSITIONS) {
    for (const dimension of ['expires_on', 'batch_expiry']) {
      const named = dimension === 'expires_on' ? 'beside a dimension of the same name' : 'with no dimension of that name';

      it(`is refused in ${position}, ${named}, without a join, grouped or not`, async () => {
        for (const dimensions of [['name'], []]) {
          await refusedAlike(dataset({ dimension, ...shape }), { dimensions, measures: ['total'], ...extra }, { member: 'expires_on' });
        }
      });

      it(`is refused in ${position}, ${named}, in a statement that joins`, async () => {
        // The preview joins nothing and refuses the joined dimension itself.
        await refusedAlike(
          dataset({ dimension, ...shape }),
          { dimensions: ['batch_name'], measures: ['total'], ...extra },
          { member: 'expires_on' },
          ['native', 'objectql'],
        );
      });
    }
  }

  it('is refused under $or beside a stored field, where the preview served the other arm', async () => {
    await refusedAlike(
      dataset(),
      { dimensions: ['name'], measures: ['total'], runtimeFilter: { $or: [{ expires_on: SOON }, { name: 's2' }] } },
      { member: 'expires_on' },
    );
  });

  it('names both ways out when a dimension has the same name, and only the stored field when none has', async () => {
    const selection = { dimensions: ['name'], measures: ['total'], runtimeFilter: { expires_on: SOON } };
    const shadowed = await refusedAlike(dataset(), selection, { member: 'expires_on' });
    expect(shadowed).toContain("A dimension is also named 'expires_on'");
    expect(shadowed).toContain("write its path 'batch.expires_on', or rename the dimension");
    const plain = await refusedAlike(dataset({ dimension: 'batch_expiry' }), selection, { member: 'expires_on' });
    expect(plain).not.toContain('dimension');
    expect(plain).toContain(`Denormalise the value onto '${BALANCE}'`);
  });

  it('CONTROL: both ways out answer the right row', async () => {
    for (const face of ['native', 'objectql'] as const) {
      for (const [ds, runtimeFilter] of [
        [dataset(), { 'batch.expires_on': SOON }],
        [dataset({ dimension: 'batch_expiry' }), { batch_expiry: SOON }],
      ] as const) {
        const { rows } = await ask(face, ds, { dimensions: ['name'], measures: ['total'], runtimeFilter });
        expect(rows, face).toEqual([{ name: 's1', total: 3 }]);
      }
    }
  });

  it('is refused on a related object too, naming that object', async () => {
    const member = 'batch.title';
    const at = { member, field: 'title', object: BATCH };
    await refusedAlike(dataset(), { dimensions: ['name'], measures: ['total'], runtimeFilter: { [member]: 'a' } }, at);
    await refusedAlike(dataset({ filter: { [member]: 'a' } }), { dimensions: ['name'], measures: ['total'] }, at);
  });

  it('is refused at the cube door', async () => {
    for (const face of ['native', 'objectql'] as const) {
      const err = await refusal(services[face]!.query({ cube: BALANCE, measures: ['count'], where: { expires_on: SOON } } as never));
      expect(err, `${face}: ${err.message}`).toMatchObject({ code: 'INVALID_FIELD', status: 400, field: 'expires_on', object: BALANCE });
      expect(err.message).toContain('a virtual formula field');
    }
  });
});
