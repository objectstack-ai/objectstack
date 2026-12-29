import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import {
  ANALYTICS_CUBE_NAME_REQUIRED,
  AnalyticsEndpoint,
  AnalyticsQueryRequestSchema,
  AnalyticsResultResponseSchema,
  GetAnalyticsMetaRequestSchema,
  AnalyticsMetadataResponseSchema,
  AnalyticsSqlResponseSchema,
} from './analytics.zod';
import type { AnalyticsMetadataResponse, AnalyticsResultResponse } from './analytics.zod';
import type { AnalyticsResult, CubeMeta } from '../contracts/analytics-service';

/** Type-level identity: true iff A and B are the same type. */
type Eq< A, B > = (< T >() => T extends A ? 1 : 2) extends (< T >() => T extends B ? 1 : 2) ? true : false;
/** Compile error when the argument is not `true`. */
type Assert< T extends true > = T;

/**
 * #6442 — the declared element of `AnalyticsMetadataResponse.data` IS the
 * `CubeMeta` contract interface, not merely shaped like it.
 *
 * `CubeMeta` in `contracts/analytics-service.ts` is what both `getMeta`
 * implementations return, and it was already correct while
 * `AnalyticsMetadataResponseSchema` was not — `packages/spec` stated one shape
 * in two files and let them disagree. Binding them here is what stops that
 * happening a second time: narrow either one alone and this goes red.
 *
 * Exported deliberately — an unread alias inside a test body is TS6196, and a
 * `@ts-expect-error`-style pin no program compiles is no pin at all.
 */
export type CubeMetaMatchesContract = Assert< Eq< AnalyticsMetadataResponse['data'][number], CubeMeta > >;

/**
 * #13078 — the declared `data` of `AnalyticsResultResponse` IS the
 * `AnalyticsResult` contract interface, not merely shaped like it.
 *
 * `POST /analytics/query` relays `IAnalyticsService.query`'s declared return
 * through `deps.success(result)` verbatim, and the contract was already
 * correct while `AnalyticsResultResponseSchema` declared a strict subset
 * (`fields[].label` / `format` / `currency` / `percentScale` and `totals`
 * were missing) — the same two-files-one-shape drift #6442 fixed for the
 * meta sibling, caught the same way. Binding them here is what stops it
 * happening a third time: narrow either one alone and this goes red.
 *
 * Exported deliberately — an unread alias inside a test body is TS6196, and a
 * `@ts-expect-error`-style pin no program compiles is no pin at all.
 */
export type AnalyticsResultMatchesContract = Assert< Eq< AnalyticsResultResponse['data'], AnalyticsResult > >;

describe('AnalyticsEndpoint', () => {
  it('should accept all valid endpoints', () => {
    for (const ep of [
      '/api/v1/analytics/query',
      '/api/v1/analytics/meta',
      '/api/v1/analytics/sql',
    ]) {
      expect(AnalyticsEndpoint.parse(ep)).toBe(ep);
    }
  });

  it('should reject invalid endpoint', () => {
    expect(() => AnalyticsEndpoint.parse('/api/v1/analytics/unknown')).toThrow();
  });
});

describe('AnalyticsQueryRequestSchema — the BARE AnalyticsQuery shape', () => {
  it('should accept a minimal bare query', () => {
    const req = AnalyticsQueryRequestSchema.parse({
      cube: 'orders',
      measures: ['total_revenue'],
    });
    expect(req.cube).toBe('orders');
    expect(req.measures).toEqual(['total_revenue']);
  });

  it('should accept the full bare shape: where (canonical), timeDimensions, order, limit', () => {
    const req = AnalyticsQueryRequestSchema.parse({
      cube: 'sales',
      measures: ['total_revenue'],
      dimensions: ['product_category'],
      where: { status: 'active', stage: { $nin: ['lost'] } },
      timeDimensions: [
        { dimension: 'created_at', granularity: 'month', dateRange: 'last_7_days' },
      ],
      order: { total_revenue: 'desc' },
      limit: 100,
      offset: 10,
      timezone: 'Asia/Shanghai',
    });
    expect(req.where).toEqual({ status: 'active', stage: { $nin: ['lost'] } });
    expect(req.timeDimensions).toHaveLength(1);
    expect(req.timezone).toBe('Asia/Shanghai');
  });

  it('should reject missing cube', () => {
    expect(() =>
      AnalyticsQueryRequestSchema.parse({ measures: ['x'] })
    ).toThrow();
  });

  // An empty cube name used to pass this schema as "a string" and reach the
  // engine, whose guard threw a plain Error — a 500 for a client input mistake,
  // while a missing `cube` answered 400. The accept set closes at the schema:
  // one issue, at `cube`, carrying the prescription the engine's own guard
  // throws too (`ANALYTICS_CUBE_NAME_REQUIRED`, imported by service-analytics).
  describe('an empty cube name is refused at the schema', () => {
    it('refuses `cube: ""` with one too_small issue at `cube` reading the prescription', () => {
      const parsed = AnalyticsQueryRequestSchema.safeParse({ cube: '', measures: ['x'] });
      expect(parsed.success).toBe(false);
      if (parsed.success) return;
      expect(parsed.error.issues).toHaveLength(1);
      expect(parsed.error.issues[0].path).toEqual(['cube']);
      expect(parsed.error.issues[0].code).toBe('too_small');
      expect(parsed.error.issues[0].message).toBe(ANALYTICS_CUBE_NAME_REQUIRED);
      expect(ANALYTICS_CUBE_NAME_REQUIRED).toMatch(/^Name the cube to query/);
    });

    it('a missing cube keeps its own issue code (invalid_type at `cube`) and reads the same prescription', () => {
      // The member carries a type-level `error` beside its `.min(1)`: the key
      // left out, the most common client mistake, gets the one sentence too,
      // while the issue code (and so the ADR-0114 field code, `required` once
      // the mapper sees the input) still tells the cases apart.
      const parsed = AnalyticsQueryRequestSchema.safeParse({ measures: ['x'] });
      expect(parsed.success).toBe(false);
      if (parsed.success) return;
      const cubeIssues = parsed.error.issues.filter((issue) => issue.path[0] === 'cube');
      expect(cubeIssues).toHaveLength(1);
      expect(cubeIssues[0].code).toBe('invalid_type');
      expect(cubeIssues[0].message).toBe(ANALYTICS_CUBE_NAME_REQUIRED);
    });

    it('a one-character name and a whitespace-only name still parse: the rule is minLength 1, nothing wider', () => {
      expect(AnalyticsQueryRequestSchema.safeParse({ cube: 'o', measures: ['x'] }).success).toBe(true);
      // Whitespace is a NAME, one no cube carries: the engine answers it
      // CUBE_NOT_FOUND / 404, and this schema does not add a second rule.
      expect(AnalyticsQueryRequestSchema.safeParse({ cube: '   ', measures: ['x'] }).success).toBe(true);
    });

    it('publishes the floor to JSON Schema as minLength 1 on `cube`', () => {
      const json = z.toJSONSchema(AnalyticsQueryRequestSchema, { io: 'input' }) as any;
      expect(json.properties.cube.minLength).toBe(1);
      expect(json.required).toContain('cube');
    });
  });

  it('should reject missing measures', () => {
    expect(() =>
      AnalyticsQueryRequestSchema.parse({ cube: 'test' })
    ).toThrow();
  });

  it('should reject the retired {cube, query: {...}} envelope (the degraded shim dialect)', () => {
    expect(() =>
      AnalyticsQueryRequestSchema.parse({
        cube: 'orders',
        query: { measures: ['total_revenue'] },
      })
    ).toThrow();
  });

  it('should reject the non-contract `filters` key (the field is `where`)', () => {
    expect(() =>
      AnalyticsQueryRequestSchema.parse({
        cube: 'orders',
        measures: ['count'],
        filters: [{ member: 'status', operator: 'equals', values: ['active'] }],
      })
    ).toThrow();
  });

  it('should reject the retired unimplemented `format` key', () => {
    expect(() =>
      AnalyticsQueryRequestSchema.parse({
        cube: 'orders',
        measures: ['count'],
        format: 'csv',
      })
    ).toThrow();
  });
});

describe('AnalyticsResultResponseSchema', () => {
  it('should accept valid result response', () => {
    const resp = AnalyticsResultResponseSchema.parse({
      success: true,
      data: {
        rows: [
          { category: 'Electronics', total: 5000 },
          { category: 'Books', total: 1200 },
        ],
        fields: [
          { name: 'category', type: 'string' },
          { name: 'total', type: 'number' },
        ],
      },
    });
    expect(resp.data.rows).toHaveLength(2);
    expect(resp.data.fields).toHaveLength(2);
    expect(resp.data.sql).toBeUndefined();
  });

  it('should accept result with sql debug info', () => {
    const resp = AnalyticsResultResponseSchema.parse({
      success: true,
      data: {
        rows: [],
        fields: [],
        sql: 'SELECT category, SUM(amount) FROM orders GROUP BY category',
      },
    });
    expect(resp.data.sql).toBeDefined();
  });

  it('should reject missing rows or fields', () => {
    expect(() =>
      AnalyticsResultResponseSchema.parse({
        success: true,
        data: { rows: [] },
      })
    ).toThrow();

    expect(() =>
      AnalyticsResultResponseSchema.parse({
        success: true,
        data: { fields: [] },
      })
    ).toThrow();
  });

  // #13078 — the AnalyticsResult members the schema used to be missing. The
  // PRESERVATION half matters as much as the parse: this schema strips
  // undeclared keys (BaseResponseSchema.extend + plain z.object), so before
  // the widening these exact payloads "passed" while the parse silently
  // dropped every one of the keys a dashboard reads.
  it('should preserve fields[].label/format/currency/percentScale — the renderer chains', () => {
    const resp = AnalyticsResultResponseSchema.parse({
      success: true,
      data: {
        rows: [{ industry: 'Retail', mrr: 5000, win_rate: 0.42 }],
        fields: [
          { name: 'industry', type: 'string', label: 'Industry' },
          { name: 'mrr', type: 'number', label: 'MRR', format: '$0,0', currency: 'USD' },
          { name: 'win_rate', type: 'number', label: 'Win rate', format: '0.0%', percentScale: 'fraction' },
        ],
      },
    });
    expect(resp.data.fields[0].label).toBe('Industry');
    expect(resp.data.fields[1].currency).toBe('USD');
    expect(resp.data.fields[2].percentScale).toBe('fraction');
    expect(resp.data.fields[2].format).toBe('0.0%');
  });

  // A dimension column's null-bucket name rides the same channel. The parse
  // strips undeclared keys, so an undeclared `nullLabel` would vanish here.
  it('should preserve fields[].nullLabel on a dimension column', () => {
    const resp = AnalyticsResultResponseSchema.parse({
      success: true,
      data: {
        rows: [{ user_id: null, event_count: 740 }],
        fields: [
          { name: 'user_id', type: 'string', label: 'User', nullLabel: 'System' },
          { name: 'event_count', type: 'number', label: 'Events' },
        ],
      },
    });
    expect(resp.data.fields[0].nullLabel).toBe('System');
    expect('nullLabel' in resp.data.fields[1]).toBe(false);
  });

  // #14492 — the built-in aggregate discriminator rides the same channel, and
  // it is the CLOSED `AggregationFunction` vocabulary: a spelling outside it is
  // refused at the member, not stripped or passed through.
  it('should preserve fields[].builtinAggregate and refuse a spelling outside the closed enum', () => {
    const resp = AnalyticsResultResponseSchema.parse({
      success: true,
      data: {
        rows: [{ status: 'active', count: 3 }],
        fields: [
          { name: 'status', type: 'string', label: 'Status' },
          { name: 'count', type: 'number', builtinAggregate: 'count' },
        ],
      },
    });
    expect(resp.data.fields[1].builtinAggregate).toBe('count');
    expect(resp.data.fields[0].builtinAggregate).toBeUndefined();

    const bad = AnalyticsResultResponseSchema.safeParse({
      success: true,
      data: { rows: [], fields: [{ name: 'count', type: 'number', builtinAggregate: 'total' }] },
    });
    expect(bad.success).toBe(false);
    expect(bad.success ? [] : bad.error.issues.map((i) => i.path.join('.'))).toContain('data.fields.0.builtinAggregate');
  });

  // `fields[].aggregate` — the measure's aggregate, stated whether or not the
  // author labelled the column, so it rides beside a `label` where
  // `builtinAggregate` never does. Same closed `AggregationFunction`
  // vocabulary: a spelling outside it is refused at the member, not stripped.
  it('should preserve fields[].aggregate beside a label and refuse a spelling outside the closed enum', () => {
    const resp = AnalyticsResultResponseSchema.parse({
      success: true,
      data: {
        rows: [{ status: 'open', task_count: 7, count: 7 }],
        fields: [
          { name: 'status', type: 'string', label: 'Status' },
          { name: 'task_count', type: 'number', label: 'Tasks', aggregate: 'count' },
          { name: 'count', type: 'number', builtinAggregate: 'count', aggregate: 'count' },
        ],
      },
    });
    expect(resp.data.fields[1].aggregate).toBe('count');
    expect(resp.data.fields[1].label).toBe('Tasks');
    expect(resp.data.fields[1].builtinAggregate).toBeUndefined();
    expect(resp.data.fields[2].aggregate).toBe('count');
    expect(resp.data.fields[2].builtinAggregate).toBe('count');
    expect(resp.data.fields[0].aggregate).toBeUndefined();

    const bad = AnalyticsResultResponseSchema.safeParse({
      success: true,
      data: { rows: [], fields: [{ name: 'task_count', type: 'number', label: 'Tasks', aggregate: 'total' }] },
    });
    expect(bad.success).toBe(false);
    const issues = bad.success ? [] : bad.error.issues;
    expect(issues.map((i) => i.path.join('.'))).toContain('data.fields.0.aggregate');
    expect(issues.find((i) => i.path.join('.') === 'data.fields.0.aggregate')?.code).toBe('invalid_value');
  });

  it('should preserve totals — the marginal-aggregate channel, grand total included', () => {
    const resp = AnalyticsResultResponseSchema.parse({
      success: true,
      data: {
        rows: [
          { region: 'EMEA', quarter: 'Q1', revenue: 100 },
          { region: 'EMEA', quarter: 'Q2', revenue: 150 },
        ],
        fields: [
          { name: 'region', type: 'string' },
          { name: 'quarter', type: 'string' },
          { name: 'revenue', type: 'number' },
        ],
        totals: [
          { dimensions: ['region'], rows: [{ region: 'EMEA', revenue: 250 }] },
          { dimensions: [], rows: [{ revenue: 250 }] },
        ],
      },
    });
    expect(resp.data.totals).toHaveLength(2);
    expect(resp.data.totals?.[1].dimensions).toEqual([]);
    expect(resp.data.totals?.[1].rows[0].revenue).toBe(250);
  });

  // `data.object` — the dataset's base object, which a consumer keys its
  // record-change refresh on. The answer that most needs it is the one with no
  // dimensions and no rows (a KPI tile before its first record), so that is the
  // payload pinned. Preservation, not just acceptance: this schema strips an
  // undeclared key, so an undeclared `object` would parse green and vanish.
  it('should preserve data.object — the dataset base object — on a dimension-less, zero-row answer', () => {
    const resp = AnalyticsResultResponseSchema.parse({
      success: true,
      data: { rows: [], fields: [{ name: 'count', type: 'number' }], object: 'showcase_project' },
    });
    expect(resp.data.object).toBe('showcase_project');

    // Optional: a cube query answer carries none, and still parses.
    const cube = AnalyticsResultResponseSchema.parse({ success: true, data: { rows: [], fields: [] } });
    expect('object' in cube.data).toBe(false);

    const bad = AnalyticsResultResponseSchema.safeParse({
      success: true,
      data: { rows: [], fields: [], object: 42 },
    });
    expect(bad.success).toBe(false);
    expect(bad.success ? [] : bad.error.issues.map((i) => i.path.join('.'))).toContain('data.object');
  });

  // The bucket's drill-through sidecars (ADR-0021 D2), on the answer that carries all
  // of them at once: a dataset grouped by a lookup (equality drill) and by a
  // quarter-bucketed date (range drill), with a grand total and a per-account
  // subtotal. Preservation, not just acceptance: this schema strips an undeclared
  // key, so an undeclared sidecar would parse green and vanish.
  const drillable = {
    rows: [
      { account: 'Acme', close_date: '2026-Q2', revenue: 100 },
      { account: 'Globex', close_date: '2026-Q3', revenue: 40 },
    ],
    fields: [
      { name: 'account', type: 'string' },
      { name: 'close_date', type: 'time' },
      { name: 'revenue', type: 'number' },
    ],
    totals: [
      { dimensions: [], rows: [{ revenue: 140 }] },
      { dimensions: ['account'], rows: [{ account: 'Acme', revenue: 100 }, { account: 'Globex', revenue: 40 }] },
    ],
    object: 'opportunity',
    dimensionFields: { account: 'account' },
    drillRawRows: [{ account: 'acc_1' }, { account: 'acc_2' }],
    drillRawTotals: [[{}], [{ account: 'acc_1' }, { account: 'acc_2' }]],
    drillRanges: [
      { close_date: { field: 'close_date', gte: '2026-04-01', lt: '2026-07-01' } },
      { close_date: { field: 'close_date', gte: '2026-07-01', lt: '2026-10-01' } },
    ],
    compareDrillRanges: [{ close_date: { field: 'close_date', gte: '2025-04-01', lt: '2025-07-01' } }, {}],
    balanceDrillRanges: [{ closing: { close_date: { field: 'close_date', lt: '2026-07-01' } }, dated: { close_date: { field: 'close_date' } }, all: {} }, {}],
    balanceDrillTotals: [
      [{ closing: { close_date: { field: 'close_date', lt: '2026-10-01' } } }],
      [{ closing: { close_date: { field: 'close_date', lt: '2026-10-01' } } }, {}],
    ],
  };

  it('should preserve all of the bucket\'s drill-through sidecars on a drillable dataset answer', () => {
    const resp = AnalyticsResultResponseSchema.parse({ success: true, data: drillable });
    expect(resp.data.dimensionFields).toEqual({ account: 'account' });
    expect(resp.data.drillRawRows).toEqual([{ account: 'acc_1' }, { account: 'acc_2' }]);
    expect(resp.data.drillRawTotals).toEqual([[{}], [{ account: 'acc_1' }, { account: 'acc_2' }]]);
    expect(resp.data.drillRanges).toEqual(drillable.drillRanges);
    expect(resp.data.compareDrillRanges).toEqual(drillable.compareDrillRanges);
    expect(resp.data.balanceDrillRanges).toEqual(drillable.balanceDrillRanges);
    expect(resp.data.balanceDrillTotals).toEqual(drillable.balanceDrillTotals);

    // Optional: a cube query answer, and a non-drillable dataset answer, carry none.
    const bare = AnalyticsResultResponseSchema.parse({ success: true, data: { rows: [], fields: [] } });
    for (const key of ['dimensionFields', 'drillRawRows', 'drillRawTotals', 'drillRanges', 'compareDrillRanges', 'balanceDrillRanges', 'balanceDrillTotals', 'drillScopes']) {
      expect(key in bare.data).toBe(false);
    }
  });

  // [#30526] The per-measure drill scope, in the spec's one filter vocabulary:
  // a measure filter, a dataset filter conjoined with it, a column holding a
  // value, the nested-relation form, and `{}` for a count over rows.
  const scopes = {
    invoice_count: {},
    paid_count: { $and: [{ kind: 'sale' }, { status: 'paid' }] },
    subtotal_sum: { $and: [{ kind: 'sale' }, { total: { $null: false } }] },
    gold_count: { account: { tier: 'gold' } },
  };

  it('should preserve every measure\'s drill scope, byte for byte', () => {
    const resp = AnalyticsResultResponseSchema.parse({ success: true, data: { ...drillable, drillScopes: scopes } });
    expect(resp.data.drillScopes).toEqual(scopes);
    expect(JSON.stringify(resp.data.drillScopes)).toBe(JSON.stringify(scopes));
  });

  it.each([
    ['a scope that is not a condition object', { paid_count: 'status = paid' }, ['data.drillScopes.paid_count']],
    ['a list in an equality slot', { paid_count: { status: ['paid', 'open'] } }, ['data.drillScopes.paid_count.status']],
    ['an $and that is not a list', { paid_count: { $and: { status: 'paid' } } }, ['data.drillScopes.paid_count.$and']],
    ['a map keyed by row instead of by measure', [{ status: 'paid' }], ['data.drillScopes']],
  ])('should refuse %s at its own path', (_label, drillScopes, paths) => {
    const bad = AnalyticsResultResponseSchema.safeParse({ success: true, data: { ...drillable, drillScopes } });
    expect(bad.success).toBe(false);
    const issued = bad.success ? [] : bad.error.issues.map((i) => i.path.join('.'));
    for (const path of paths) expect(issued.some((p) => p.startsWith(path)), `${path} in ${issued.join(' | ')}`).toBe(true);
  });

  it.each([
    ['dimensionFields', { account: 42 }, 'data.dimensionFields.account'],
    ['drillRawRows', { account: 'acc_1' }, 'data.drillRawRows'],
    ['drillRawTotals', [{ account: 'acc_1' }], 'data.drillRawTotals.0'],
    ['drillRanges', [{ close_date: { field: 'close_date', gte: '2026-04-01' } }], 'data.drillRanges.0.close_date.lt'],
    ['compareDrillRanges', { close_date: { field: 'close_date', gte: '2025-04-01', lt: '2025-07-01' } }, 'data.compareDrillRanges'],
    ['balanceDrillTotals', [{ closing: {} }], 'data.balanceDrillTotals.0'],
  ])('should refuse a malformed %s at its own path', (key, value, path) => {
    const bad = AnalyticsResultResponseSchema.safeParse({
      success: true,
      data: { ...drillable, [key]: value },
    });
    expect(bad.success).toBe(false);
    expect(bad.success ? [] : bad.error.issues.map((i) => i.path.join('.'))).toEqual([path]);
  });

  it('should reject a percentScale outside the closed vocabulary, and a totals entry without dimensions', () => {
    expect(() =>
      AnalyticsResultResponseSchema.parse({
        success: true,
        data: {
          rows: [],
          fields: [{ name: 'win_rate', type: 'number', percentScale: 'percent' }],
        },
      })
    ).toThrow();

    expect(() =>
      AnalyticsResultResponseSchema.parse({
        success: true,
        data: {
          rows: [],
          fields: [],
          totals: [{ rows: [] }],
        },
      })
    ).toThrow();
  });
});

describe('GetAnalyticsMetaRequestSchema', () => {
  it('should accept empty request', () => {
    const req = GetAnalyticsMetaRequestSchema.parse({});
    expect(req.cube).toBeUndefined();
  });

  it('should accept request with cube filter', () => {
    const req = GetAnalyticsMetaRequestSchema.parse({ cube: 'orders' });
    expect(req.cube).toBe('orders');
  });
});

/**
 * #6442 — `data` is the `CubeMeta[]` discovery projection the endpoint really
 * serves, NOT the `{ cubes: CubeSchema[] }` wrapper it used to declare.
 *
 * The three cases here previously pinned the old declaration, and every one of
 * them was re-judged rather than re-spelled: the first pinned a body no
 * implementation has ever produced (replaced with the real one), the second only
 * needed the wrapper dropped, and the third — "should reject missing cubes" —
 * would have kept passing against the new schema for the WRONG reason (`{}` is
 * not an array either), pinning a `cubes` key that no longer exists. It is
 * replaced by the assertion that carries the actual load of this change: the
 * previously-declared shape is now rejected.
 */
describe('AnalyticsMetadataResponseSchema — the CubeMeta[] projection', () => {
  /**
   * A real `GET /analytics/meta` body: what `AnalyticsService.getMeta` builds —
   * measure/dimension names CUBE-QUALIFIED, `title` projected from the
   * definition's `label`, `description` and a measure's `format` copied from
   * the definition when it declares them, and no `sql` anywhere.
   */
  const SERVED_BODY = {
    success: true,
    data: [
      {
        name: 'orders',
        title: 'Orders',
        description: 'Every order placed in the shop',
        measures: [
          {
            name: 'orders.total_revenue',
            type: 'sum',
            title: 'Total Revenue',
            description: 'Sum of order amounts',
            format: '$0,0.00',
          },
        ],
        dimensions: [
          { name: 'orders.status', type: 'string', title: 'Status', description: 'Fulfilment status' },
        ],
      },
    ],
  };

  it('accepts the body the endpoint actually serves', () => {
    const resp = AnalyticsMetadataResponseSchema.parse(SERVED_BODY);
    expect(resp.data).toHaveLength(1);
    expect(resp.data[0].name).toBe('orders');
    // The substance of the projection: qualified member names, display titles,
    // and no `sql` reaching the client.
    expect(resp.data[0].measures[0].name).toBe('orders.total_revenue');
    expect(resp.data[0].measures[0].title).toBe('Total Revenue');
    expect(resp.data[0].dimensions[0].name).toBe('orders.status');
    expect(resp.data[0]).not.toHaveProperty('sql');
    // The descriptions and the measure format are DECLARED members: a key the
    // object schema did not declare would be stripped by this parse, not kept.
    expect(resp.data[0].description).toBe('Every order placed in the shop');
    expect(resp.data[0].measures[0].description).toBe('Sum of order amounts');
    expect(resp.data[0].measures[0].format).toBe('$0,0.00');
    expect(resp.data[0].dimensions[0].description).toBe('Fulfilment status');
  });

  it('accepts an empty cube list', () => {
    const resp = AnalyticsMetadataResponseSchema.parse({ success: true, data: [] });
    expect(resp.data).toHaveLength(0);
  });

  it('REJECTS the previously-declared `{ cubes: CubeSchema[] }` wrapper', () => {
    // This is the direction of the fix, stated as a test: the old declaration
    // described a body no implementation produced, so a client written against
    // it read `data.cubes` and got `undefined`. That shape must now fail loudly
    // rather than be quietly accepted alongside the real one.
    expect(() =>
      AnalyticsMetadataResponseSchema.parse({
        success: true,
        data: {
          cubes: [
            {
              name: 'orders',
              sql: 'SELECT * FROM orders',
              measures: { total_revenue: { label: 'Total Revenue', type: 'sum', sql: 'amount' } },
              dimensions: { status: { label: 'Status', type: 'string', sql: 'status' } },
            },
          ],
        },
      }),
    ).toThrow();
  });

  it('requires each measure/dimension to carry `name` and `type`', () => {
    expect(() =>
      AnalyticsMetadataResponseSchema.parse({
        success: true,
        data: [{ name: 'orders', measures: [{ title: 'Total Revenue' }], dimensions: [] }],
      }),
    ).toThrow();
  });

  it('declares exactly the `CubeMeta` contract shape, element for element', () => {
    // The compile-time half is `CubeMetaMatchesContract` at module scope below —
    // it must be EXPORTED to be a real check: a type alias declared inside this
    // function body and never read is TS6196 under `noUnusedLocals`, and
    // deleting it would leave every gate just as green (the phantom-check shape
    // AGENTS.md names).
    //
    // Runtime half: a value typed as the contract parses against the schema.
    const fromContract: CubeMeta = {
      name: 'orders',
      measures: [{ name: 'orders.total_revenue', type: 'sum' }],
      dimensions: [{ name: 'orders.status', type: 'string' }],
    };
    expect(() => AnalyticsMetadataResponseSchema.parse({ success: true, data: [fromContract] })).not.toThrow();

    // Every optional member the contract declares survives the parse, on the
    // member kind that declares it: `format` is a measure's, not a dimension's.
    const fullContract: CubeMeta = {
      name: 'orders',
      title: 'Orders',
      description: 'd',
      measures: [{ name: 'orders.total_revenue', type: 'sum', title: 't', description: 'd', format: '0.0%' }],
      dimensions: [{ name: 'orders.status', type: 'string', title: 't', description: 'd' }],
    };
    expect(AnalyticsMetadataResponseSchema.parse({ success: true, data: [fullContract] }).data).toEqual([fullContract]);
    const [cube] = AnalyticsMetadataResponseSchema.parse({
      success: true,
      data: [{ ...fullContract, dimensions: [{ name: 'orders.status', type: 'string', format: '0.0%' }] }],
    }).data;
    expect(cube.dimensions[0]).not.toHaveProperty('format');
  });
});

describe('AnalyticsSqlResponseSchema', () => {
  it('should accept valid SQL response', () => {
    const resp = AnalyticsSqlResponseSchema.parse({
      success: true,
      data: {
        sql: 'SELECT COUNT(*) FROM orders WHERE status = $1',
        params: ['active'],
      },
    });
    expect(resp.data.sql).toContain('SELECT');
    expect(resp.data.params).toEqual(['active']);
  });

  it('should accept empty params', () => {
    const resp = AnalyticsSqlResponseSchema.parse({
      success: true,
      data: {
        sql: 'SELECT 1',
        params: [],
      },
    });
    expect(resp.data.params).toHaveLength(0);
  });

  it('should reject missing sql or params', () => {
    expect(() =>
      AnalyticsSqlResponseSchema.parse({
        success: true,
        data: { params: [] },
      })
    ).toThrow();

    expect(() =>
      AnalyticsSqlResponseSchema.parse({
        success: true,
        data: { sql: 'SELECT 1' },
      })
    ).toThrow();
  });
});
