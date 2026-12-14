// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#36190] The dataset query door refuses a scalar comparison on a
 * SINGLE-VALUE media column the storing driver keeps as JSON — the second
 * JSON-column class, outside #36168's `multiple` population.
 *
 * Before, a single-value `image` / `file` field on a deployment still inside
 * the ADR-0104 dual-encoding window stored the JSON string `"file_1"`, which
 * no declaration names as JSON-stored: `{ pic: 'file_1' }` and
 * `{ pic: { $in: ['file_1'] } }` compiled `pic = 'file_1'` on the native
 * dataset face and answered `200` with a count of `0`, `$ne` answered `200`
 * with every row, and the draft preview answered its own counts (1 and 3,
 * matching the bare id it drafts). `POST /api/v1/data/:object/query` refuses
 * the same filter `400` `INVALID_FILTER`, and so does this door's ObjectQL
 * strategy, which hands the leaf to the engine and `driver-sql`.
 *
 * Driven through `queryDataset` on the production composition, as #36168's
 * suite is: a real `AnalyticsServicePlugin` over a real engine and `SqlDriver`
 * (SQLite), whose media columns have not moved, so the driver answers
 * `'single-value-media'` for both fields.
 *
 * What these pins hold:
 * - `=` (explicit and implicit), `$in` and `$ne` on an `image` field and on a
 *   `file` field: refused on the native face, the ObjectQL face and the draft
 *   preview, code AND status, naming the field and prescribing the
 *   media-column move (NOT `$contains`, which answers no rows on this class);
 * - one message across faces where they name one spelling — as #36168's suite
 *   pins it: the equality pair is the one asymmetry, because the ObjectQL
 *   face's leaf reaches `driver-sql` as the BARE spelling (`{ "pic": value }`)
 *   while the native compile and the preview name it `$eq`;
 * - CONTROL: the same operators on a scalar `text` column are answered with
 *   the right count on every face — the refusal reads the column's storage
 *   class, not the operator;
 * - CONTROL: the words differ from the `multi-value-or-json` class's, so a
 *   reader of either is given the repair that works on their column.
 *
 * [#36862] The last `describe` pins `$contains` / `$notContains`, which the
 * refusal above leaves answered, to ONE answer across the data door and the
 * three dataset faces on the same fixture: membership inside the window (a
 * JSON string has no member, so no row and every row), the substring test once
 * the columns have moved.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { jsonColumnOperatorRefusalText } from '@objectstack/core';
import { DatasetSchema, type Dataset } from '@objectstack/spec/ui';
import type { AnalyticsQuery, StrategyContext } from '@objectstack/spec/contracts';
import type { Cube } from '@objectstack/spec/data';
import { NativeSQLStrategy } from '../strategies/native-sql-strategy.js';
import { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const OBJECT = 'os36190_item';

/** Four rows, one holding the media value the card's filters name. */
const ROWS = [
  { id: 'r1', label: 'a', pic: 'file_1', doc: 'file_1' },
  { id: 'r2', label: 'b', pic: 'file_2', doc: 'file_2' },
  { id: 'r3', label: 'c', pic: null, doc: null },
  { id: 'r4', label: 'd', pic: null, doc: null },
] as const;

const DATASET = DatasetSchema.parse({
  name: 'os36190_items',
  label: 'Items',
  object: OBJECT,
  dimensions: [{ name: 'label', field: 'label', type: 'string' }],
  measures: [{ name: 'cnt', aggregate: 'count' }],
}) as Dataset;

type Face = 'native' | 'objectql' | 'preview';
const FACES: readonly Face[] = ['native', 'objectql', 'preview'];

/** The single-value media fields: the two `MULTI_CAPABLE_TYPES` members of the file family, declared scalar. */
const MEDIA_FIELDS = ['pic', 'doc'] as const;

/** A `'protocol'` service answering one pending seed draft of the same rows, which routes `previewDrafts` onto the draft preview. */
const pendingSeedProtocol = {
  getMetaItems: async () => [{ name: 'os36190_seed', object: OBJECT }],
  getMetaItem: async () => ({ item: { records: ROWS } }),
};

const quiet = { debug() {}, info() {}, warn() {}, error() {}, trace() {}, fatal() {}, child() { return quiet; } };

type Refusal = Error & { code?: string; status?: number };

const refusalOf = (p: Promise<unknown>): Promise<Refusal> =>
  p.then<never, Refusal>(
    (out) => {
      throw new Error(`expected a refusal, but the query answered ${JSON.stringify(out)}`);
    },
    (e) => e as Refusal,
  );

/**
 * The filters the native and ObjectQL faces hand the driver in one spelling, so
 * both print one message. The equality pair is absent: see the header.
 */
const SAME_SPELLING_ON_LIVE_FACES = new Set(['$in', '$ne']);

/** The refused filters: the card's `=` / `$in` / `$ne` set, explicit and implicit. */
const REFUSED: Array<[string, (f: string) => Record<string, unknown>]> = [
  ['$eq', (f) => ({ [f]: { $eq: 'file_1' } })],
  ['implicit equality', (f) => ({ [f]: 'file_1' })],
  ['$in', (f) => ({ [f]: { $in: ['file_1'] } })],
  ['$ne', (f) => ({ [f]: { $ne: 'file_1' } })],
];

/**
 * The production composition, once per suite: a real engine over a real
 * `SqlDriver` (SQLite, `driverConfig` added to its config), the fixture rows,
 * and an `AnalyticsServicePlugin` per strategy face. The draft preview rides
 * the ObjectQL face's service with `previewDrafts`.
 */
async function composeFaces(driverConfig: Record<string, unknown> = {}): Promise<{
  engine: ObjectQL;
  services: Record<'native' | 'objectql', AnalyticsService>;
}> {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, ...driverConfig } as never);
  const engine = new ObjectQL({ logger: quiet } as never);
  engine.registerDriver(driver as never, true);
  await engine.init();
  engine.registry.registerObject({
    name: OBJECT,
    label: 'Item',
    fields: {
      label: { name: 'label', type: 'text' },
      pic: { name: 'pic', type: 'image' },
      doc: { name: 'doc', type: 'file' },
    },
  } as never);
  await engine.syncSchemas();
  await installDefaultOrganization(engine as never);
  for (const row of ROWS) await engine.insert(OBJECT, { ...row } as never);

  const services = {} as Record<'native' | 'objectql', AnalyticsService>;
  for (const [face, caps] of [
    ['native', undefined],
    ['objectql', () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false })],
  ] as const) {
    const registered: Record<string, unknown> = {};
    const provided: Record<string, unknown> = { data: engine, protocol: pendingSeedProtocol };
    await new AnalyticsServicePlugin({ ...(caps ? { queryCapabilities: caps } : {}) } as never).init({
      getService: (name: string) => provided[name] ?? registered[name],
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger: quiet,
    } as never);
    services[face] = registered.analytics as AnalyticsService;
  }
  return { engine, services };
}

describe('[#36190] the dataset door refuses a scalar comparison on a single-value media column', () => {
  let engine: ObjectQL;
  const services: Partial<Record<'native' | 'objectql', AnalyticsService>> = {};

  const ask = (face: Face, runtimeFilter?: Record<string, unknown>, dataset: Dataset = DATASET) =>
    services[face === 'preview' ? 'objectql' : face]!.queryDataset(
      dataset,
      { measures: ['cnt'], ...(runtimeFilter ? { runtimeFilter } : {}) } as never,
      undefined,
      face === 'preview' ? { previewDrafts: true } : undefined,
    );

  const countOf = async (face: Face, runtimeFilter?: Record<string, unknown>): Promise<number> => {
    const result = (await ask(face, runtimeFilter)) as { rows: Array<Record<string, unknown>> };
    return Number(result.rows[0]?.cnt ?? 0);
  };

  const expectRefusal = (err: Refusal, field: string, label: string): void => {
    expect(err, label).toBeInstanceOf(Error);
    expect(err.code, `${label}: ${err.message}`).toBe('INVALID_FILTER');
    expect(err.status, label).toBe(400);
    expect(err.message, label).toContain(`"${field}"`);
    // The media class's repair, not the membership one: `$contains` finds no
    // member in a single JSON string.
    expect(err.message, label).not.toContain('"$contains"');
  };

  beforeAll(async () => {
    const composed = await composeFaces();
    engine = composed.engine;
    Object.assign(services, composed.services);
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('CONTROL: the fixture is served unfiltered on every face', async () => {
    for (const face of FACES) expect(await countOf(face), face).toBe(4);
  });

  it('CONTROL: the storing driver reads both media columns as the single-value media class', () => {
    const classOf = (driver: { jsonColumnFieldClass(t: string, f: string): unknown }) =>
      MEDIA_FIELDS.map((f) => driver.jsonColumnFieldClass(OBJECT, f));
    expect(classOf(engine.getDriverForObject(OBJECT) as never)).toEqual(['single-value-media', 'single-value-media']);
  });

  for (const field of MEDIA_FIELDS) {
    for (const [label, filterOf] of REFUSED) {
      it(`${field}: ${label} → 400 INVALID_FILTER naming the field, on every face`, async () => {
        const [native, objectql, preview] = await Promise.all(
          FACES.map((face) => refusalOf(ask(face, filterOf(field)))),
        );
        expectRefusal(native, field, `native ${label}`);
        expectRefusal(objectql, field, `objectql ${label}`);
        expectRefusal(preview, field, `preview ${label}`);
        if (SAME_SPELLING_ON_LIVE_FACES.has(label)) expect(native.message, label).toBe(objectql.message);
        expect(preview.message, label).toBe(native.message);
      });
    }
  }

  it("the dataset's own `filter` is refused alike, in the same words on every face", async () => {
    const scoped = { ...DATASET, filter: { pic: { $in: ['file_1'] } } } as Dataset;
    const [native, objectql, preview] = await Promise.all(FACES.map((face) => refusalOf(ask(face, undefined, scoped))));
    expectRefusal(native, 'pic', 'native');
    expectRefusal(objectql, 'pic', 'objectql');
    expectRefusal(preview, 'pic', 'preview');
    expect(native.message).toBe(objectql.message);
    expect(preview.message).toBe(native.message);
    // …and the dataset's own `filter` names `$in` on every face, so the three
    // messages above are the SAME sentence, not three spellings of one rule.
  });

  it('the words are the media class\'s, which differ from the multi-value class\'s', async () => {
    const err = await refusalOf(ask('native', { pic: { $in: ['file_1'] } }));
    expect(err.message).toContain(jsonColumnOperatorRefusalText('pic', '$in', false, 'single-value-media').diagnostic);
    expect(err.message).not.toContain(jsonColumnOperatorRefusalText('pic', '$in', false, 'multi-value-or-json').diagnostic);
  });

  it('CONTROL: the same operators on a scalar column are answered, with the right count', async () => {
    const expected: Array<[Record<string, unknown>, number]> = [
      [{ label: { $eq: 'a' } }, 1],
      [{ label: 'a' }, 1],
      [{ label: { $in: ['a', 'b'] } }, 2],
      [{ label: { $ne: 'a' } }, 3],
    ];
    for (const face of FACES) {
      for (const [filter, count] of expected) {
        expect(await countOf(face, filter), `${face} ${JSON.stringify(filter)}`).toBe(count);
      }
    }
  });

  it('CONTROL: a presence predicate on the media column is still answered', async () => {
    for (const face of FACES) {
      expect(await countOf(face, { pic: { $null: true } }), face).toBe(2);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────

describe('[#36190] CONTROL: a deployment whose media columns have moved is not refused, and answers', () => {
  // The refusal reads the storing driver's class, never the declared type: once
  // the media columns hold the bare id (`fileColumnsMoved: true`), the column
  // is comparable and every face answers it. Reading `image` / `file` instead
  // would refuse here and take a working capability away.
  let engine: ObjectQL;
  let services: Record<'native' | 'objectql', AnalyticsService>;

  const countOf = async (face: Face, runtimeFilter: Record<string, unknown>): Promise<number> => {
    const result = (await services[face === 'preview' ? 'objectql' : face].queryDataset(
      DATASET,
      { measures: ['cnt'], runtimeFilter } as never,
      undefined,
      face === 'preview' ? { previewDrafts: true } : undefined,
    )) as { rows: Array<Record<string, unknown>> };
    return Number(result.rows[0]?.cnt ?? 0);
  };

  beforeAll(async () => {
    ({ engine, services } = await composeFaces({ fileColumnsMoved: true }));
  });

  afterAll(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
  });

  it('the storing driver reads neither media column as JSON', () => {
    const driver = engine.getDriverForObject(OBJECT) as unknown as { jsonColumnFieldClass(t: string, f: string): unknown };
    expect(MEDIA_FIELDS.map((f) => driver.jsonColumnFieldClass(OBJECT, f))).toEqual([undefined, undefined]);
  });

  for (const field of MEDIA_FIELDS) {
    it(`${field}: equality and $in answer the one matching row on every face`, async () => {
      for (const face of FACES) {
        for (const filter of [{ [field]: 'file_1' }, { [field]: { $eq: 'file_1' } }, { [field]: { $in: ['file_1'] } }]) {
          expect(await countOf(face, filter), `${face} ${JSON.stringify(filter)}`).toBe(1);
        }
      }
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────

describe('[#36862] $contains on a single-value media column answers one way on the data door and every dataset face', () => {
  // Before, inside the window, `pic {$contains: 'file'}` counted 0 on the data
  // door and the ObjectQL face (driver-sql's membership finds no member in the
  // JSON string "file_2"), 2 on the native face (a text match over the stored
  // JSON text) and 2 on the draft preview (a text match over the drafted id);
  // `'"file_1"'`, quotes included, counted 1 on the native face alone. The
  // native compile and the preview now read the storing driver's class, as the
  // refusal above does, and ask the data door's membership there.
  type Door = 'data' | Face;
  const DOORS: readonly Door[] = ['data', ...FACES];

  /** The card's three comparands: the exact id, a prefix of both ids, the id as its stored JSON text. */
  const COMPARANDS = ['file_1', 'file', '"file_1"'] as const;

  const countOn = async (
    door: Door,
    engine: ObjectQL,
    services: Record<'native' | 'objectql', AnalyticsService>,
    filter: Record<string, unknown>,
  ): Promise<number> => {
    if (door === 'data') return ((await engine.find(OBJECT, { where: filter } as never)) as unknown[]).length;
    const result = (await services[door === 'preview' ? 'objectql' : door].queryDataset(
      DATASET,
      { measures: ['cnt'], runtimeFilter: filter } as never,
      undefined,
      door === 'preview' ? { previewDrafts: true } : undefined,
    )) as { rows: Array<Record<string, unknown>> };
    return Number(result.rows[0]?.cnt ?? 0);
  };

  /** Every door's count for one filter, keyed by door, so a failure prints the whole split. */
  const countsOn = async (
    engine: ObjectQL,
    services: Record<'native' | 'objectql', AnalyticsService>,
    filter: Record<string, unknown>,
  ): Promise<Record<Door, number>> => {
    const out = {} as Record<Door, number>;
    for (const door of DOORS) out[door] = await countOn(door, engine, services, filter);
    return out;
  };

  const everyDoor = (n: number): Record<Door, number> =>
    Object.fromEntries(DOORS.map((door) => [door, n])) as Record<Door, number>;

  describe('inside the ADR-0104 window (media columns not moved): membership, which a JSON string never satisfies', () => {
    let engine: ObjectQL;
    let services: Record<'native' | 'objectql', AnalyticsService>;

    beforeAll(async () => {
      ({ engine, services } = await composeFaces());
    });

    afterAll(async () => {
      try { await engine?.destroy(); } catch { /* noop */ }
    });

    it('CONTROL: the storing driver reads both media columns as the single-value media class', () => {
      const driver = engine.getDriverForObject(OBJECT) as unknown as { jsonColumnFieldClass(t: string, f: string): unknown };
      expect(MEDIA_FIELDS.map((f) => driver.jsonColumnFieldClass(OBJECT, f))).toEqual(['single-value-media', 'single-value-media']);
    });

    for (const field of MEDIA_FIELDS) {
      for (const comparand of COMPARANDS) {
        it(`${field}: $contains ${JSON.stringify(comparand)} matches no row, and $notContains every row, on every door`, async () => {
          expect(await countsOn(engine, services, { [field]: { $contains: comparand } })).toEqual(everyDoor(0));
          expect(await countsOn(engine, services, { [field]: { $notContains: comparand } })).toEqual(everyDoor(ROWS.length));
        });
      }
    }

    it('CONTROL: on a scalar text column the pair keeps the substring test on every door', async () => {
      expect(await countsOn(engine, services, { label: { $contains: 'a' } })).toEqual(everyDoor(1));
      expect(await countsOn(engine, services, { label: { $notContains: 'a' } })).toEqual(everyDoor(3));
    });
  });

  describe('a dialect with no membership construct: the class still compiles to its constant, never a refusal', () => {
    // On `'unknown'` and `mssql` the native compile has no membership
    // construct. The declared JSON-stored population is declined there (its
    // members are real, so the engine answers), but a single JSON string has no member on ANY
    // dialect, so this class keeps being answered, now with the constant the
    // construct would give: before, these dialects answered it `200` with the
    // text match, and a refusal would have narrowed the native face.
    const CUBE = {
      name: OBJECT,
      title: 'Items',
      sql: OBJECT,
      measures: { cnt: { label: 'Count', type: 'count', sql: '*' } },
      dimensions: { label: { label: 'Label', type: 'string', sql: 'label' } },
      public: true,
    } as unknown as Cube;
    const query = (where: unknown): AnalyticsQuery => ({ cube: OBJECT, measures: ['cnt'], where }) as AnalyticsQuery;
    const ctxFor = (dialect?: string): StrategyContext =>
      ({
        getCube: (name: string) => (name === OBJECT ? CUBE : undefined),
        declaredValueShape: (object: string, field: string) =>
          object !== OBJECT ? undefined : field === 'pic' ? { type: 'image' } : field === 'tags' ? { type: 'tags' } : { type: 'text' },
        jsonColumnFieldClass: (object: string, field: string) =>
          object === OBJECT && field === 'pic' ? 'single-value-media' : undefined,
        ...(dialect ? { sqlDialect: () => dialect } : {}),
        queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }),
        executeRawSql: async () => [],
      }) as unknown as StrategyContext;

    for (const dialect of [undefined, 'mssql'] as const) {
      const label = dialect ?? "'unknown'";
      it(`${label}: $contains compiles to false and $notContains to true, binding nothing`, async () => {
        const strategy = new NativeSQLStrategy();
        for (const [op, constant] of [['$contains', '1 = 0'], ['$notContains', '1 = 1']] as const) {
          const q = query({ pic: { [op]: 'file_1' } });
          expect(strategy.canHandle(q, ctxFor(dialect)), op).toBe(true);
          const { sql, params } = await strategy.generateSql(q, ctxFor(dialect));
          expect(sql, op).toContain(constant);
          expect(params ?? [], op).toEqual([]);
        }
      });

      it(`${label}: CONTROL a declared JSON-stored field is still declined there, so the engine answers it`, () => {
        // Its members are real and this compiler has no construct for them
        // here (#36168's decline); the media class above is not declined.
        expect(new NativeSQLStrategy().canHandle(query({ tags: { $contains: 'a' } }), ctxFor(dialect))).toBe(false);
      });
    }
  });

  describe('CONTROL: the media columns moved: the substring test over the bare id, on every door', () => {
    // The class read is the storing driver's, never the declared type: once
    // the column holds the bare id, every door keeps the text match it always
    // gave, so reading `image` / `file` would have turned these answers to 0.
    let engine: ObjectQL;
    let services: Record<'native' | 'objectql', AnalyticsService>;

    beforeAll(async () => {
      ({ engine, services } = await composeFaces({ fileColumnsMoved: true }));
    });

    afterAll(async () => {
      try { await engine?.destroy(); } catch { /* noop */ }
    });

    /** [comparand, `$contains` count, `$notContains` count] over `file_1`, `file_2` and two nulls. */
    const MOVED: Array<[string, number, number]> = [['file_1', 1, 3], ['file', 2, 2], ['"file_1"', 0, 4]];

    for (const field of MEDIA_FIELDS) {
      for (const [comparand, hits, misses] of MOVED) {
        it(`${field}: $contains ${JSON.stringify(comparand)} counts ${hits}, $notContains ${misses}, on every door`, async () => {
          expect(await countsOn(engine, services, { [field]: { $contains: comparand } })).toEqual(everyDoor(hits));
          expect(await countsOn(engine, services, { [field]: { $notContains: comparand } })).toEqual(everyDoor(misses));
        });
      }
    }
  });
});
