/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type {
  AnalyticsQuery as SpecAnalyticsQuery,
  AnalyticsResult as SpecAnalyticsResult,
  DatasetCompareTo as SpecDatasetCompareTo,
  DatasetSelection as SpecDatasetSelection,
} from '@objectstack/spec/contracts';
import type { PercentScale as SpecPercentScale } from '@objectstack/spec/data';
// The shared drill-filter builder + its range type (objectui#3813): the date
// sidecar's only consumer, imported rather than reproduced so the assertions
// below are about the SAME code the dashboard widget and report renderer run.
import { buildDatasetDrillFilter, type DatasetDrillRange } from '@object-ui/core';
import { DATASET_QUERY_BATCH_MAX_QUERIES } from '@objectstack/spec/api';
import {
  ObjectStackAdapter,
  isAnalyticsNotInstalledError,
} from './index';
import { clearSharedDiscoveryCache } from './sharedDiscovery';

/** A fetch mock that answers discovery + records the dataset-query POST. */
function makeFetch(datasetResponse: { ok: boolean; status?: number; body: unknown }) {
  const calls: Array<{ url: string; init?: any }> = [];
  const fetchImpl = vi.fn(async (url: any, init?: any) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u.includes('/api/v1/discovery')) {
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data: { version: 'v1', routes: {} } }) } as any;
    }
    if (u.includes('/api/v1/analytics/dataset/query')) {
      return {
        ok: datasetResponse.ok,
        status: datasetResponse.status ?? (datasetResponse.ok ? 200 : 400),
        statusText: datasetResponse.ok ? 'OK' : 'Bad Request',
        json: async () => datasetResponse.body,
      } as any;
    }
    return { ok: true, status: 200, statusText: 'OK', json: async () => ({}) } as any;
  });
  return { fetchImpl, calls };
}

const inlineDataset = {
  name: 'sales', label: 'Sales', object: 'opportunity', include: ['account'],
  dimensions: [{ name: 'region', field: 'account.region', type: 'string' }],
  measures: [{ name: 'revenue', aggregate: 'sum', field: 'amount' }],
};
const selection = { dimensions: ['region'], measures: ['revenue'] };

describe('ObjectStackAdapter.queryDataset', () => {
  beforeEach(() => clearSharedDiscoveryCache());

  it('POSTs the inline dataset + selection and returns rows/fields', async () => {
    const { fetchImpl, calls } = makeFetch({
      ok: true,
      body: { rows: [{ region: 'NA', revenue: 100 }], fields: [{ name: 'revenue', type: 'number' }] },
    });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', token: 'tok_123', autoReconnect: false, fetch: fetchImpl as any });

    const result = await adapter.queryDataset(inlineDataset as any, selection);

    expect(result.rows).toEqual([{ region: 'NA', revenue: 100 }]);
    expect(result.fields).toEqual([{ name: 'revenue', type: 'number' }]);

    const post = calls.find((c) => c.url.includes('/analytics/dataset/query'))!;
    expect(post.url).toBe('http://localhost:3000/api/v1/analytics/dataset/query');
    expect(post.init.method).toBe('POST');
    expect(post.init.headers.Authorization).toBe('Bearer tok_123');
    expect(JSON.parse(post.init.body)).toEqual({ dataset: inlineDataset, selection });
  });

  it('sends datasetName when given a string', async () => {
    const { fetchImpl, calls } = makeFetch({ ok: true, body: { rows: [], fields: [] } });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });
    await adapter.queryDataset('sales', selection);
    const post = calls.find((c) => c.url.includes('/analytics/dataset/query'))!;
    expect(JSON.parse(post.init.body)).toEqual({ datasetName: 'sales', selection });
  });

  it('unwraps a { success, data } envelope', async () => {
    const { fetchImpl } = makeFetch({ ok: true, body: { success: true, data: { rows: [{ x: 1 }], fields: [] } } });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });
    const result = await adapter.queryDataset(inlineDataset as any, selection);
    expect(result.rows).toEqual([{ x: 1 }]);
  });

  it('throws (no silent fallback) with the server message on a 4xx', async () => {
    const { fetchImpl } = makeFetch({ ok: false, status: 400, body: { code: 'DATASET_INVALID', message: 'relationship not declared' } });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });
    await expect(adapter.queryDataset(inlineDataset as any, selection)).rejects.toThrow(/relationship not declared/);
  });

  // framework#3891 retired the degraded in-kernel analytics fallback, so a
  // deployment without @objectstack/service-analytics answers 501 (REST route
  // present, no service) or 404 (framework#4019 stopped mounting the routes).
  // Neither is an authoring mistake — the caller gets a typed, readable error
  // instead of `Dataset query failed: 501 Not Implemented — …`.
  describe('analytics capability absent', () => {
    it('maps 501 NOT_IMPLEMENTED to a readable ANALYTICS_NOT_INSTALLED error', async () => {
      const { fetchImpl } = makeFetch({
        ok: false,
        status: 501,
        body: {
          code: 'NOT_IMPLEMENTED',
          message: 'Analytics dataset query is not available on this deployment (no analytics service with queryDataset).',
        },
      });
      const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });

      const err = await adapter.queryDataset(inlineDataset as any, selection).catch((e) => e);

      expect(isAnalyticsNotInstalledError(err)).toBe(true);
      expect(err.code).toBe('ANALYTICS_NOT_INSTALLED');
      expect(err.message).toContain('Analytics capability is not installed');
      expect(err.message).toContain('@objectstack/service-analytics');
    });

    it('maps a 404 (routes not mounted) the same way', async () => {
      const { fetchImpl } = makeFetch({ ok: false, status: 404, body: { error: 'Not found' } });
      const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });

      const err = await adapter.queryDataset(inlineDataset as any, selection).catch((e) => e);

      expect(isAnalyticsNotInstalledError(err)).toBe(true);
    });

    it('leaves a real compile error alone (it is NOT a missing capability)', async () => {
      const { fetchImpl } = makeFetch({ ok: false, status: 400, body: { message: 'relationship not declared in include' } });
      const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });

      const err = await adapter.queryDataset(inlineDataset as any, selection).catch((e) => e);

      expect(isAnalyticsNotInstalledError(err)).toBe(false);
      expect(String(err.message)).toContain('relationship not declared');
    });
  });
});

/* -------------------------------------------------------------------------- */
/* objectui#5663 — one branch per SERVER CONDITION, keyed on the ADR-0112       */
/* `code`, never on "the endpoint errored".                                     */
/*                                                                             */
/* Every body below is the wire answer its producer actually writes, copied     */
/* from the framework rather than imagined here — that is the whole point of    */
/* the fixtures, since the defect was a client that decided what the server had */
/* said without reading the field the server said it in:                        */
/*                                                                             */
/*   route absent      404 wrapped `ROUTE_NOT_FOUND`  @objectstack/runtime,     */
/*                                                    dispatcher-plugin.ts      */
/*   service absent    501 flat    `NOT_IMPLEMENTED`  @objectstack/rest,        */
/*                                                    registerAnalyticsEndpoints*/
/*   dataset unknown   404 flat    `NOT_FOUND`        same route, the           */
/*                                                    `datasetName` lookup miss */
/*   not signed in     401 flat    `UNAUTHENTICATED`  ANONYMOUS_DENY_BODY,      */
/*                                                    @objectstack/core         */
/*                                                                             */
/* The first two and the third SHARE HTTP 404. That collision is the defect,    */
/* so the pins below are written to fail if anyone reintroduces a status test.  */
/* -------------------------------------------------------------------------- */
/**
 * objectstack#27585 — which world a dataset query reads. The page URL's
 * `?preview=draft` decides when the caller says nothing (the draft preview of
 * an app); `previewDrafts` is the caller saying it, for a surface that is a
 * draft window without the URL flag (the Studio canvas). Either way the draft
 * world is one flag on the one request, the server resolves the dataset.
 */
describe('ObjectStackAdapter.queryDataset — the draft world (objectstack#27585)', () => {
  beforeEach(() => clearSharedDiscoveryCache());
  afterEach(() => vi.unstubAllGlobals());

  async function postedBody(
    search: string,
    options?: { previewDrafts?: boolean },
  ): Promise<Record<string, unknown>> {
    vi.stubGlobal('window', { location: { search } });
    const { fetchImpl, calls } = makeFetch({ ok: true, body: { rows: [], fields: [] } });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });
    await adapter.queryDataset('draft_sales', selection, options);
    const posts = calls.filter((c) => c.url.includes('/analytics/dataset/query'));
    expect(posts).toHaveLength(1);
    return JSON.parse(posts[0].init.body);
  }

  it('asks for the draft world when the caller passes previewDrafts, with no URL flag', async () => {
    expect(await postedBody('', { previewDrafts: true })).toEqual({
      datasetName: 'draft_sales',
      selection,
      previewDrafts: true,
    });
  });

  it('reads the published world when neither the caller nor the URL asks', async () => {
    expect(await postedBody('')).toEqual({ datasetName: 'draft_sales', selection });
  });

  it('still follows the page URL when the caller says nothing', async () => {
    expect(await postedBody('?preview=draft')).toEqual({
      datasetName: 'draft_sales',
      selection,
      previewDrafts: true,
    });
  });

  it("takes the caller's previewDrafts: false over the URL flag", async () => {
    expect(await postedBody('?preview=draft', { previewDrafts: false })).toEqual({
      datasetName: 'draft_sales',
      selection,
    });
  });
});

describe('ObjectStackAdapter.queryDataset — error branch mapping (objectui#5663)', () => {
  beforeEach(() => clearSharedDiscoveryCache());

  const adapterFor = (fetchImpl: any) =>
    new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });

  /** The dispatcher's 404 for a url no route is registered for. */
  const ROUTE_NOT_FOUND_BODY = {
    success: false,
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: 'Not Found',
      httpStatus: 404,
      hint: 'No handler matched this request. Check the API discovery endpoint for available routes.',
    },
  };
  /** The REST route's 404 when `body.datasetName` matches no saved dataset. */
  const DATASET_NOT_FOUND_BODY = {
    code: 'NOT_FOUND',
    message: 'Dataset "opportunity_metrics" not found.',
  };
  /** `ANONYMOUS_DENY_BODY` — note `error` carries the CODE, not the message. */
  const UNAUTHENTICATED_BODY = {
    error: 'UNAUTHENTICATED',
    code: 'UNAUTHENTICATED',
    message: 'Authentication is required to access this endpoint.',
  };

  it('route absent (404 ROUTE_NOT_FOUND, wrapped envelope) → capability not installed', async () => {
    const { fetchImpl } = makeFetch({ ok: false, status: 404, body: ROUTE_NOT_FOUND_BODY });

    const err = await adapterFor(fetchImpl).queryDataset('opportunity_metrics', selection).catch((e) => e);

    expect(err.code).toBe('ANALYTICS_NOT_INSTALLED');
    // Read out of the WRAPPED envelope — a reader that only knew the flat shape
    // would see no code here and reach the branch by luck of the status.
    expect(err.serverCode).toBe('ROUTE_NOT_FOUND');
    expect(err.message).toContain('@objectstack/service-analytics');
  });

  it('service absent (501 NOT_IMPLEMENTED) → capability not installed', async () => {
    const { fetchImpl } = makeFetch({
      ok: false,
      status: 501,
      body: {
        code: 'NOT_IMPLEMENTED',
        message: 'Analytics dataset query is not available on this deployment (no analytics service with queryDataset).',
      },
    });

    const err = await adapterFor(fetchImpl).queryDataset('opportunity_metrics', selection).catch((e) => e);

    expect(err.code).toBe('ANALYTICS_NOT_INSTALLED');
    expect(err.serverCode).toBe('NOT_IMPLEMENTED');
  });

  it('dataset unknown (404 NOT_FOUND) → dataset-not-defined, NOT capability-missing', async () => {
    const { fetchImpl } = makeFetch({ ok: false, status: 404, body: DATASET_NOT_FOUND_BODY });

    const err = await adapterFor(fetchImpl).queryDataset('opportunity_metrics', selection).catch((e) => e);

    expect(err.code).toBe('ANALYTICS_DATASET_NOT_FOUND');
    expect(err.serverCode).toBe('NOT_FOUND');
    expect(err.datasetName).toBe('opportunity_metrics');
    // The regression itself: SAME status as the branch above, different answer.
    expect(isAnalyticsNotInstalledError(err)).toBe(false);
  });

  it('not signed in (401 UNAUTHENTICATED) → its own branch, neither of the other two', async () => {
    const { fetchImpl } = makeFetch({ ok: false, status: 401, body: UNAUTHENTICATED_BODY });

    const err = await adapterFor(fetchImpl).queryDataset('opportunity_metrics', selection).catch((e) => e);

    expect(err.code).toBe('ANALYTICS_UNAUTHENTICATED');
    expect(err.serverCode).toBe('UNAUTHENTICATED');
    expect(isAnalyticsNotInstalledError(err)).toBe(false);
    expect(err.message).toMatch(/not authenticated/i);
  });

  /* ------------------------------------------------------------------------ */
  /* The reported incident, replayed byte-for-byte.                            */
  /* ------------------------------------------------------------------------ */
  it('replays the reported prod banner: no install-a-plugin advice, and the app upgrade is named', async () => {
    const { fetchImpl } = makeFetch({ ok: false, status: 404, body: DATASET_NOT_FOUND_BODY });

    const err = await adapterFor(fetchImpl).queryDataset('opportunity_metrics', selection).catch((e) => e);

    // What the operator on `os-2gv9x5.objectos.ai` was told to do, and must not
    // be told again: install a server plugin, for an installed-app version skew.
    expect(err.message).not.toContain('capability is not installed');
    expect(err.message).not.toContain('AnalyticsServicePlugin');
    expect(err.message).not.toContain('@objectstack/service-analytics');
    // What they should have been told.
    expect(err.message).toContain('Dataset "opportunity_metrics"');
    expect(err.message).toContain('not defined in this environment');
    expect(err.message).toContain('upgrade the installed app');
  });

  /* ------------------------------------------------------------------------ */
  /* The headline and the parenthetical cannot disagree.                       */
  /*                                                                           */
  /* The original banner quoted `Dataset "opportunity_metrics" not found.` in   */
  /* its own parenthetical while its headline said the capability was missing.  */
  /* A diagnostic that quotes its subject and then overrides its meaning is     */
  /* worse than one that says nothing, because it reads as authoritative. The   */
  /* structural fix is that the headline is now a pure function of `code` and   */
  /* the parenthetical a verbatim quote of `message` from the SAME response, so */
  /* the pins below walk every branch and assert both halves at once.          */
  /* ------------------------------------------------------------------------ */
  describe('headline and parenthetical are read off the same answer', () => {
    const branches = [
      { name: 'route absent', status: 404, body: ROUTE_NOT_FOUND_BODY, quoted: 'Not Found', headline: /capability is not installed/ },
      { name: 'dataset unknown', status: 404, body: DATASET_NOT_FOUND_BODY, quoted: 'Dataset "opportunity_metrics" not found.', headline: /is not defined in this environment/ },
      { name: 'not signed in', status: 401, body: UNAUTHENTICATED_BODY, quoted: 'Authentication is required to access this endpoint.', headline: /not authenticated/ },
    ] as const;

    for (const branch of branches) {
      it(`${branch.name}: quotes the server verbatim and says the same thing in the headline`, async () => {
        const { fetchImpl } = makeFetch({ ok: false, status: branch.status, body: branch.body });

        const err = await adapterFor(fetchImpl).queryDataset('opportunity_metrics', selection).catch((e) => e);

        expect(err.message).toContain(`(server said: ${branch.quoted})`);
        expect(err.message).toMatch(branch.headline);
        // …and none of the OTHER branches' headlines. This is the assertion the
        // old mapping failed: it quoted this branch's message under a different
        // branch's headline.
        for (const other of branches) {
          if (other.name === branch.name) continue;
          expect(err.message).not.toMatch(other.headline);
        }
      });
    }
  });

  /* ------------------------------------------------------------------------ */
  /* The status is consulted ONLY when there is no code to read.               */
  /* ------------------------------------------------------------------------ */
  describe('no ADR-0112 code in the answer', () => {
    it('a bare 404 is still the capability-missing branch — no ObjectStack route wrote it', async () => {
      const { fetchImpl } = makeFetch({ ok: false, status: 404, body: { error: 'Not found' } });

      const err = await adapterFor(fetchImpl).queryDataset('opportunity_metrics', selection).catch((e) => e);

      expect(err.code).toBe('ANALYTICS_NOT_INSTALLED');
      // Nothing named a code, so nothing is claimed about which producer spoke.
      expect(err.serverCode).toBeUndefined();
    });

    it('a bare 401 is the unauthenticated branch', async () => {
      const { fetchImpl } = makeFetch({ ok: false, status: 401, body: {} });

      const err = await adapterFor(fetchImpl).queryDataset('opportunity_metrics', selection).catch((e) => e);

      expect(err.code).toBe('ANALYTICS_UNAUTHENTICATED');
      expect(err.serverCode).toBeUndefined();
    });

    it('a non-JSON error body does not throw the mapping itself', async () => {
      const fetchImpl = vi.fn(async (url: any) => {
        const u = String(url);
        if (u.includes('/api/v1/discovery')) {
          return { ok: true, status: 200, statusText: 'OK', json: async () => ({ success: true, data: { version: 'v1', routes: {} } }) } as any;
        }
        return {
          ok: false, status: 502, statusText: 'Bad Gateway',
          json: async () => { throw new SyntaxError('Unexpected token < in JSON'); },
        } as any;
      });

      const err = await adapterFor(fetchImpl).queryDataset('opportunity_metrics', selection).catch((e) => e);

      expect(err.code).toBeUndefined();
      expect(String(err.message)).toContain('Dataset query failed: 502');
    });
  });

  /* ------------------------------------------------------------------------ */
  /* A 404 this client does not recognise is NOT quietly relabelled.           */
  /* ------------------------------------------------------------------------ */
  it('a 404 with an unrecognised code keeps its server detail instead of claiming a capability is missing', async () => {
    // `CUBE_NOT_FOUND` (404) is a real analytics gate that reaches this route
    // through the ADR-0112 envelope passthrough. Under the old status test it
    // was ALSO reported as "install @objectstack/service-analytics"; the point
    // of branching on `code` is that an unknown condition now reads as unknown
    // rather than as the one condition the status happened to be tested for.
    const { fetchImpl } = makeFetch({
      ok: false, status: 404,
      body: { code: 'CUBE_NOT_FOUND', message: 'Cube "revenue" is not defined.' },
    });

    const err = await adapterFor(fetchImpl).queryDataset('opportunity_metrics', selection).catch((e) => e);

    expect(isAnalyticsNotInstalledError(err)).toBe(false);
    expect(err.code).toBeUndefined();
    expect(String(err.message)).toContain('Cube "revenue" is not defined.');
  });
});

/* -------------------------------------------------------------------------- */
/* objectui#3613 — the `selection` parameter IS the spec type, not a copy.      */
/*                                                                             */
/* Compile-time pins. A violation is a `tsc --noEmit` error, not a runtime      */
/* failure: this package's tsconfig.json includes its whole `src/**` (tests     */
/* included), so these are checked by `pnpm --filter @object-ui/data-objectstack*/
/* type-check` with no separate tsconfig.typetests.json — the same property     */
/* spec-symbol-batch6.test.ts documents and relies on.                          */
/* -------------------------------------------------------------------------- */

type Assert<T extends true> = T;
type IsAny<T> = 0 extends 1 & T ? true : false;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;
type HasKey<T, K extends PropertyKey> = K extends keyof T ? true : false;

/** The declared type of `queryDataset`'s second parameter, read off the method. */
type SelectionParam = Parameters<ObjectStackAdapter['queryDataset']>[1];

describe('queryDataset(selection) is @objectstack/spec DatasetSelection itself', () => {
  it('is pinned at compile time', () => {
    type _SpecNotAny = Assert<Equal<IsAny<SpecDatasetSelection>, false>>;

    // THE pin. `Equal` rather than a two-way `extends` on purpose: a
    // restatement that merely *overlaps* the contract satisfies mutual
    // assignability in the drifted direction too (a required `dimension` is
    // still assignable TO an optional one). Structural identity is the only
    // assertion a hand copy cannot pass while drifting.
    type _IsTheSpecType = Assert<Equal<SelectionParam, SpecDatasetSelection>>;

    expect(true).toBe(true);
  });

  // The three drifts the deleted copy had accumulated, named individually so a
  // future reader learns what a restatement costs — not just that one existed.
  it('pins compareTo as the spec DatasetCompareTo, with dimension OPTIONAL', () => {
    type CompareTo = NonNullable<SelectionParam['compareTo']>;
    type _IsSpecCompareTo = Assert<Equal<CompareTo, SpecDatasetCompareTo>>;

    // objectstack#5011 made `dimension` optional BECAUSE the executor resolves
    // it (exactly one dated time dimension → that one; zero or several → a loud
    // error listing the candidates). The copy declared it required, so the
    // compiler demanded from every typed caller precisely the consumer-side
    // dimension guess that change forbids — turning a loud executor error into
    // a silently wrong comparison window.
    type _DimensionOptional = Assert<Equal<CompareTo['dimension'], string | undefined>>;
    type _DimensionWasNotRequired = Assert<Equal<Equal<CompareTo['dimension'], string>, false>>;
    // …and the shape with no `dimension` at all is a legal authoring surface.
    type _KindOnlyIsValid = Assert<
      { kind: 'previousPeriod' } extends CompareTo ? true : false
    >;

    expect(true).toBe(true);
  });

  it('pins timeDimensions at the spec shape, not `unknown[]`', () => {
    type _IsSpecTimeDimensions = Assert<
      Equal<SelectionParam['timeDimensions'], SpecAnalyticsQuery['timeDimensions']>
    >;
    type _NotUnknownArray = Assert<
      Equal<Equal<SelectionParam['timeDimensions'], unknown[] | undefined>, false>
    >;
    // The entry shape the executor's compareTo resolution reads (`dateRange`
    // present ⇒ shiftable) — invisible through `unknown[]`.
    type Entry = NonNullable<SelectionParam['timeDimensions']>[number];
    type _EntryHasDimension = Assert<Equal<Entry['dimension'], string>>;
    type _EntryHasDateRange = Assert<HasKey<Entry, 'dateRange'>>;

    expect(true).toBe(true);
  });

  it('pins runtimeFilter as a FilterCondition and carries dateGranularity', () => {
    // The copy widened `runtimeFilter` to `Record<string, unknown>`, which
    // erases the `$and`/`$or`/`$not` vocabulary the server parses.
    type _RuntimeFilterNarrowed = Assert<
      Equal<Equal<SelectionParam['runtimeFilter'], Record<string, unknown> | undefined>, false>
    >;
    type _RuntimeFilterKnowsLogicalOps = Assert<
      HasKey<NonNullable<SelectionParam['runtimeFilter']>, '$and'>
    >;

    // `dateGranularity` (framework#3588) is the drift nobody had noticed: the
    // copy never grew the key, so a typed caller could not bucket a trend by
    // month at all. A restatement does not only drift on the fields it has — it
    // also stops at whatever the contract looked like the day it was written.
    type _HasDateGranularity = Assert<HasKey<SelectionParam, 'dateGranularity'>>;
    // The same lesson holds for this pin, so it names the five buckets rather
    // than restating the whole enum: a bucket the spec adds is not a red here,
    // and a widening to `string` still is.
    type _DateGranularityEnum = Assert<
      Equal<
        Exclude<'day' | 'week' | 'month' | 'quarter' | 'year', SelectionParam['dateGranularity']>,
        never
      >
    >;
    type _DateGranularityIsClosed = Assert<
      Equal<string extends SelectionParam['dateGranularity'] ? true : false, false>
    >;

    expect(true).toBe(true);
  });

  // The runtime half of the same fact: the adapter must forward `compareTo`
  // VERBATIM. If it ever "helpfully" filled a `dimension` in to satisfy its own
  // old declaration, the executor would stop resolving and every caller's
  // comparison window would depend on the adapter's guess.
  it('forwards a dimension-less compareTo to the server untouched', async () => {
    const { fetchImpl, calls } = makeFetch({ ok: true, body: { rows: [], fields: [] } });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });

    await adapter.queryDataset('sales', {
      dimensions: ['region'],
      measures: ['revenue'],
      timeDimensions: [{ dimension: 'closedAt', granularity: 'month', dateRange: ['2026-01-01', '2026-03-31'] }],
      compareTo: { kind: 'previousPeriod' },
    });

    const post = calls.find((c) => c.url.includes('/analytics/dataset/query'))!;
    const sent = JSON.parse(post.init.body);
    expect(sent.selection.compareTo).toEqual({ kind: 'previousPeriod' });
    expect(sent.selection.compareTo).not.toHaveProperty('dimension');
  });
});

/* -------------------------------------------------------------------------- */
/* objectui#3752 — the RESULT's `fields` element is the spec type, not a copy.  */
/*                                                                             */
/* Same drift family as #3613 above, on the other side of the call: the return  */
/* type hand-listed five keys and had already stopped at the contract of the    */
/* day it was written — no `percentScale`. Compile-time pins, checked by        */
/* `pnpm --filter @object-ui/data-objectstack type-check` for the reason that   */
/* section documents (this package's tsconfig.json compiles its own tests).     */
/* -------------------------------------------------------------------------- */

/** What `queryDataset` RESOLVES to, read off the method. */
type DatasetEnvelope = Awaited<ReturnType<ObjectStackAdapter['queryDataset']>>;
/** …and the declared shape of one result column. */
type ResultField = DatasetEnvelope['fields'][number];

describe('queryDataset result fields ARE @objectstack/spec AnalyticsResult fields', () => {
  it('is pinned at compile time', () => {
    type _SpecNotAny = Assert<Equal<IsAny<SpecAnalyticsResult>, false>>;

    // THE pin: structural identity with the spec's element, so the declaration
    // cannot lag the contract again. `Equal` rather than `extends` for the
    // #3613 reason — a narrower copy stays assignable while drifting.
    type _IsTheSpecField = Assert<Equal<ResultField, SpecAnalyticsResult['fields'][number]>>;

    // The single key the deleted copy was missing, named so a reader learns
    // WHICH omission cost something rather than merely that one existed.
    type _HasPercentScale = Assert<HasKey<ResultField, 'percentScale'>>;
    type _PercentScaleIsTheSpecUnion = Assert<
      Equal<ResultField['percentScale'], SpecPercentScale | undefined>
    >;
    // …and not a widened `string`: 'fraction' | 'whole' is the whole point —
    // a renderer branches on it instead of guessing from the value (#3136).
    type _PercentScaleIsNotString = Assert<
      Equal<Equal<ResultField['percentScale'], string | undefined>, false>
    >;

    // The exact shape this replaced, kept as a NEGATIVE pin: restoring the
    // hand-written five keys turns this red, so the sabotage direction is
    // recorded in the test rather than in a commit message.
    type _NotTheFiveKeyCopy = Assert<
      Equal<
        Equal<ResultField, { name: string; type: string; label?: string; format?: string; currency?: string }>,
        false
      >
    >;

    expect(true).toBe(true);
  });

  // Why only `fields` is spec-owned and the envelope is not (objectui#3752
  // direction B). The REST route answers `AnalyticsResult` PLUS ADR-0021 D2
  // drill sidecars, but this method rebuilds its own object from the payload
  // and never copies `sql` — so declaring the envelope as `AnalyticsResult &
  // {…}` would advertise a key the adapter structurally cannot return.
  it('pins the envelope as NOT an AnalyticsResult (no `sql`)', () => {
    type _NoSql = Assert<Equal<HasKey<DatasetEnvelope, 'sql'>, false>>;
    // The drill sidecars the spec type does not carry stay locally declared.
    type _HasDrillObject = Assert<HasKey<DatasetEnvelope, 'object'>>;
    type _HasDimensionFields = Assert<HasKey<DatasetEnvelope, 'dimensionFields'>>;
    type _HasDrillRawRows = Assert<HasKey<DatasetEnvelope, 'drillRawRows'>>;
    type _HasDrillRawTotals = Assert<HasKey<DatasetEnvelope, 'drillRawTotals'>>;
    type _HasDrillRanges = Assert<HasKey<DatasetEnvelope, 'drillRanges'>>;

    expect(true).toBe(true);
  });

  // The runtime half: a column's `percentScale` must reach the caller verbatim.
  // The adapter passes `fields` through untouched, so this guards against a
  // future "normalisation" quietly dropping the key the declaration now shows.
  it('returns a percentage column with its percentScale untouched', async () => {
    const { fetchImpl } = makeFetch({
      ok: true,
      body: {
        rows: [{ region: 'NA', winRate: 1 }],
        fields: [
          { name: 'region', type: 'string', label: 'Region' },
          { name: 'winRate', type: 'number', label: 'Win rate', format: '0.0%', percentScale: 'fraction' },
        ],
      },
    });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });

    const result = await adapter.queryDataset(inlineDataset as any, selection);

    // Read through the DECLARED type, not `as any`: this line is the reason the
    // issue was filed — before the fix it did not compile.
    const winRate = result.fields.find((f) => f.name === 'winRate')!;
    expect(winRate.percentScale).toBe('fraction');
    const region = result.fields.find((f) => f.name === 'region')!;
    expect(region.percentScale).toBeUndefined();
  });
});

/* -------------------------------------------------------------------------- */
/* objectui#3813 — the date-range drill sidecar reaches the caller.            */
/*                                                                             */
/* Third instance of the same family as #3613/#3752, this time on the RUNTIME   */
/* face: `queryDataset` rebuilds its result by hand-picking keys off the        */
/* payload, and `drillRanges` was never in the list — so the server's #1752     */
/* date-bucket drill scope was silently dropped by the only real adapter, and   */
/* a date-only dashboard/report lost its entire drill entry point (`canDrill`   */
/* can only be true via these ranges when no equality drill dim exists).        */
/*                                                                             */
/* The envelopes below are the SHAPES THE SERVER ACTUALLY SENDS, not idealised  */
/* ones — that distinction is why the existing consumer tests could not see the */
/* bug (they mock a data source and feed `drillRanges` in directly):            */
/*   - `POST /analytics/dataset/query` answers `res.json(result)` — a BARE      */
/*     result, no `{ success, data }` wrapper (objectstack `rest-server.ts`);    */
/*   - it carries `sql`, which this adapter deliberately does not return;       */
/*   - for a DATE-ONLY grouping the server sets `object` + `drillRanges` and    */
/*     NOTHING else drill-related: `service-analytics` excludes date dims from  */
/*     `drillDims`, so `dimensionFields` / `drillRawRows` are absent entirely.  */
/* -------------------------------------------------------------------------- */

/** Sales bucketed by month only — no non-date dimension, so no equality drill. */
const monthlyDataset = {
  name: 'sales_by_month', label: 'Sales by month', object: 'opportunity',
  dimensions: [{ name: 'closed_month', field: 'close_date', type: 'date', dateGranularity: 'month' }],
  measures: [{ name: 'revenue', aggregate: 'sum', field: 'amount' }],
};
const monthlySelection = { dimensions: ['closed_month'], measures: ['revenue'] };

/**
 * `DatasetWidget`'s drill predicate, reproduced from the widget rather than
 * restated: `drillDims` is `dimensions.filter((d) => d in dimensionFields)` and
 * `canDrill = !!drillObject && (drillDims.length > 0 || !!drillRanges?.length)`
 * (`packages/plugin-dashboard/src/DatasetWidget.tsx:590-593`; the report
 * renderer's per-row `hasRange` gate at `DatasetReportRenderer.tsx:431` and its
 * pivot twin at `:855` are the same fact per row). Fed straight from the
 * adapter's return so the assertion is about what the ADAPTER produced.
 */
function consumerDrillView(
  result: Awaited<ReturnType<ObjectStackAdapter['queryDataset']>>,
  dimensions: string[],
) {
  const drillDims = result.dimensionFields ? dimensions.filter((d) => d in result.dimensionFields!) : [];
  return {
    drillDims,
    canDrill: !!result.object && (drillDims.length > 0 || !!result.drillRanges?.length),
  };
}

describe('queryDataset passes the server drillRanges sidecar through (#1752)', () => {
  beforeEach(() => clearSharedDiscoveryCache());

  it('keeps drillRanges verbatim for a DATE-ONLY grouping, so canDrill is true', async () => {
    const { fetchImpl } = makeFetch({
      ok: true,
      // The real envelope: bare (no success/data wrapper), with `sql`, with
      // `object` re-set by the range block, and WITHOUT dimensionFields /
      // drillRawRows — the server emits none of those for a date-only grouping.
      body: {
        rows: [
          { closed_month: '2026-05', revenue: 100 },
          { closed_month: '2026-06', revenue: 250 },
        ],
        fields: [
          { name: 'closed_month', type: 'date', label: 'Closed month' },
          { name: 'revenue', type: 'number', label: 'Revenue', format: '$0,0' },
        ],
        sql: 'SELECT date_trunc(...) AS closed_month, SUM(amount) AS revenue FROM opportunity GROUP BY 1',
        object: 'opportunity',
        drillRanges: [
          { closed_month: { field: 'close_date', gte: '2026-05-01', lt: '2026-06-01' } },
          { closed_month: { field: 'close_date', gte: '2026-06-01', lt: '2026-07-01' } },
        ],
      },
    });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });

    const result = await adapter.queryDataset(monthlyDataset as any, monthlySelection);

    // (1) The key arrives at the caller, untouched and row-aligned. Read through
    // the DECLARED type, not `as any` — before the fix this line did not compile.
    expect(result.drillRanges).toEqual([
      { closed_month: { field: 'close_date', gte: '2026-05-01', lt: '2026-06-01' } },
      { closed_month: { field: 'close_date', gte: '2026-06-01', lt: '2026-07-01' } },
    ]);
    expect(result.drillRanges).toHaveLength(result.rows.length);

    // (2) The mock really is the server's date-only shape, not a convenient one:
    // if these ever become defined, the fixture stopped exercising the case
    // where `drillRanges` is the ONLY thing that can make a widget drillable.
    expect(result.dimensionFields).toBeUndefined();
    expect(result.drillRawRows).toBeUndefined();

    // (3) The issue's acceptance anchor, evaluated with the consumers' own
    // predicate: a date-only chart is drillable again.
    const { drillDims, canDrill } = consumerDrillView(result, monthlySelection.dimensions);
    expect(drillDims).toEqual([]);
    expect(canDrill).toBe(true);

    // (4) …and the drilled filter really scopes to the CLICKED bucket, built by
    // the shared `buildDatasetDrillFilter` the widget and the report both call.
    expect(buildDatasetDrillFilter(result.drillRawRows?.[1], drillDims, result.dimensionFields ?? {}, undefined, result.drillRanges?.[1]))
      .toEqual({ close_date: { $gte: '2026-06-01', $lt: '2026-07-01' } });
  });

  it('keeps BOTH sidecars for a mixed date + non-date grouping (no superset drill)', async () => {
    const { fetchImpl } = makeFetch({
      ok: true,
      body: {
        rows: [{ region: 'North America', closed_month: '2026-06', revenue: 250 }],
        fields: [
          { name: 'region', type: 'string', label: 'Region' },
          { name: 'closed_month', type: 'date', label: 'Closed month' },
          { name: 'revenue', type: 'number', label: 'Revenue' },
        ],
        object: 'opportunity',
        // Equality sidecars cover the non-date dim only (and carry the RAW value
        // `NA`, not the row's resolved label "North America"); the date dim gets
        // a range instead.
        // A base-object field: a `relationship.field` path drills as one
        // nested-relation condition (`resolveDatasetDrillFilter`) and the
        // synchronous builder refuses one.
        dimensionFields: { region: 'region' },
        drillRawRows: [{ region: 'NA' }],
        drillRanges: [{ closed_month: { field: 'close_date', gte: '2026-06-01', lt: '2026-07-01' } }],
      },
    });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });

    const result = await adapter.queryDataset(monthlyDataset as any, { dimensions: ['region', 'closed_month'], measures: ['revenue'] });

    const { drillDims, canDrill } = consumerDrillView(result, ['region', 'closed_month']);
    expect(canDrill).toBe(true);
    expect(drillDims).toEqual(['region']);

    // Both halves in one filter. Without the range the drill was a SUPERSET —
    // clicking June's bar opened every month for that region.
    expect(buildDatasetDrillFilter(result.drillRawRows?.[0], drillDims, result.dimensionFields ?? {}, { stage: 'won' }, result.drillRanges?.[0]))
      // objectui#9137 re-spelled the COMPOSITION: the runtime filter is now
      // conjoined through `composeDrillFilter` rather than spread into the
      // drill filter, and the half-open range arrives as two `$and` children
      // on one field (`convertFiltersToAST` emits a node per bound). Both
      // halves are still here, which is this test's claim — without the range
      // the drill was a superset.
      .toEqual({
        $and: [
          { stage: 'won' },
          {
            $and: [
              { region: 'NA' },
              { close_date: { $gte: '2026-06-01' } },
              { close_date: { $lt: '2026-07-01' } },
            ],
          },
        ],
      });
  });

  it('leaves drillRanges undefined when the server sends none (non-date grouping)', async () => {
    const { fetchImpl } = makeFetch({
      ok: true,
      body: {
        rows: [{ region: 'NA', revenue: 100 }],
        fields: [{ name: 'revenue', type: 'number' }],
        object: 'opportunity',
        dimensionFields: { region: 'account.region' },
        drillRawRows: [{ region: 'NA' }],
      },
    });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });

    const result = await adapter.queryDataset(inlineDataset as any, selection);

    // Absent stays absent — the passthrough must not invent an empty array,
    // which would flip `canDrill`'s `!!drillRanges?.length` reasoning nowhere
    // but would make the two sidecars' index alignment meaningless.
    expect(result.drillRanges).toBeUndefined();
    expect(consumerDrillView(result, ['region']).canDrill).toBe(true);
  });

  it('keeps the ranges of the comparison beside them, an empty entry included (objectstack#45463)', async () => {
    const compareDrillRanges = [{ close_date: { field: 'close_date', gte: '2025-06-01', lt: '2025-07-01' } }, {}];
    const answer = async (body: Record<string, unknown>) => {
      const { fetchImpl } = makeFetch({ ok: true, body: { rows: [{ revenue: 1 }, { revenue: 2 }], fields: [], ...body } });
      const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });
      return (await adapter.queryDataset(inlineDataset as any, selection)).compareDrillRanges;
    };
    expect(await answer({ compareDrillRanges })).toEqual(compareDrillRanges);
    expect(await answer({})).toBeUndefined();
  });

  it('keeps the ranges behind balance measures (objectstack#46444)', async () => {
    const balanceDrillRanges = [{ closing: { posted: { field: 'day', lt: '2026-04-01' } } }, {}];
    const { fetchImpl } = makeFetch({ ok: true, body: { rows: [{ closing: 1 }, { closing: 2 }], fields: [], balanceDrillRanges } });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });
    expect((await adapter.queryDataset(inlineDataset as any, selection)).balanceDrillRanges).toEqual(balanceDrillRanges);
  });

  it('keeps the ranges behind the balances of the totals (objectstack#46472)', async () => {
    const balanceDrillTotals = [[{ closing: { posted: { field: 'day', lt: '2026-06-01' } } }], [{}]];
    const { fetchImpl } = makeFetch({ ok: true, body: { rows: [{ closing: 1 }], fields: [], balanceDrillTotals } });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });
    expect((await adapter.queryDataset(inlineDataset as any, selection)).balanceDrillTotals).toEqual(balanceDrillTotals);
  });

  it('is pinned at compile time as the SHARED DatasetDrillRange, not a restatement', () => {
    type DrillRanges = NonNullable<DatasetEnvelope['drillRanges']>;
    type RangeEntry = DrillRanges[number][string];

    // THE pin. `@object-ui/core`'s `DatasetDrillRange` is the single in-repo
    // declaration of this shape — it is what `buildDatasetDrillFilter` accepts
    // and what `DatasetWidget` / `DatasetReportRenderer` type their state with.
    // Nothing in `@objectstack/spec` owns it yet (the producer's own
    // `AnalyticsResultWithDrill` is local to `service-analytics`), so identity
    // with the shared interface is the strongest available contract pin: a local
    // `{ field: string; gte: string; lt: string }` copy — the shape a reader is
    // most tempted to write here — fails this line, per #3613's lesson that a
    // restatement stays assignable while it drifts.
    type _IsTheSharedType = Assert<Equal<RangeEntry, DatasetDrillRange>>;
    type _SharedTypeNotAny = Assert<Equal<IsAny<DatasetDrillRange>, false>>;

    // Row-aligned array of dimension NAME → range, mirroring `drillRawRows`.
    type _IsRowAlignedArray = Assert<Equal<DrillRanges, Array<Record<string, DatasetDrillRange>>>>;
    // Optional, because the server omits it whenever no date dim was bucketed.
    type _IsOptional = Assert<Equal<DatasetEnvelope['drillRanges'], DrillRanges | undefined>>;

    expect(true).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/* objectstack-ai/objectstack#30526 — the per-measure drill scope. A dataset    */
/* number is computed under the dataset's own `filter` and the measure's own    */
/* `filter`, which a host never reads; the server states them per measure in    */
/* `drillScopes`. The return here is hand-picked, so an unlisted key is dropped */
/* (measured: before this section the sidecar never reached a consumer).        */
/* -------------------------------------------------------------------------- */

describe('queryDataset passes the server drillScopes sidecar through (#30526)', () => {
  beforeEach(() => clearSharedDiscoveryCache());

  const scopes = {
    paid_count: { $and: [{ kind: 'sale' }, { status: 'paid' }] },
    invoice_count: {},
  };

  async function answer(body: Record<string, unknown>) {
    const { fetchImpl } = makeFetch({
      ok: true,
      body: {
        rows: [{ region: 'NA', paid_count: 2, invoice_count: 4 }],
        fields: [{ name: 'paid_count', type: 'number' }, { name: 'invoice_count', type: 'number' }],
        object: 'invoice',
        dimensionFields: { region: 'region' },
        drillRawRows: [{ region: 'NA' }],
        ...body,
      },
    });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });
    return adapter.queryDataset(inlineDataset as any, { dimensions: ['region'], measures: ['paid_count', 'invoice_count'] } as any);
  }

  it('keeps every scope verbatim, an empty `{}` scope included', async () => {
    const result = await answer({ drillScopes: scopes });
    expect(result.drillScopes).toEqual(scopes);
    // `{}` is "drillable, no extra condition", distinct from an absent key
    // ("offers no drill"): the passthrough must not drop or collapse it.
    expect(Object.keys(result.drillScopes ?? {})).toEqual(['paid_count', 'invoice_count']);
  });

  it('leaves drillScopes undefined when the server sends none', async () => {
    const result = await answer({});
    expect(result.drillScopes).toBeUndefined();
  });

  it.each([
    ['an array', [scopes.paid_count]],
    ['a string', 'kind = sale'],
    ['null', null],
  ])('drops %s in the drillScopes slot rather than handing it on', async (_label, value) => {
    const result = await answer({ drillScopes: value });
    expect(result.drillScopes).toBeUndefined();
  });

  it('is pinned at compile time as the spec AnalyticsResult drillScopes', () => {
    type _Declared = Assert<HasKey<DatasetEnvelope, 'drillScopes'>>;
    type _IsTheSpecSlot = Assert<Equal<DatasetEnvelope['drillScopes'], SpecAnalyticsResult['drillScopes']>>;
    type _SpecSlotNotAny = Assert<Equal<IsAny<SpecAnalyticsResult['drillScopes']>, false>>;
    expect(true).toBe(true);
  });
});

describe('queryDataset names the referencing item\'s package as ?package= (ADR-0150 D5, objectstack#32077)', () => {
  beforeEach(() => clearSharedDiscoveryCache());

  const adapterWith = (fetchImpl: unknown) =>
    new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });
  const datasetCalls = (calls: Array<{ url: string; init?: any }>) =>
    calls.filter((c) => c.url.includes('/api/v1/analytics/dataset/query'));

  it('two packages holding one name: each caller sends its own package as the exact qualifier', async () => {
    const { fetchImpl, calls } = makeFetch({ ok: true, body: { rows: [], fields: [] } });
    const adapter = adapterWith(fetchImpl);
    await adapter.queryDataset('sales', selection, { packageId: 'com.acme.alpha' });
    await adapter.queryDataset('sales', selection, { packageId: 'com.acme.beta' });
    const sent = datasetCalls(calls);
    expect(sent.map((c) => new URL(c.url).searchParams.getAll('package'))).toEqual([['com.acme.alpha'], ['com.acme.beta']]);
    // The name stays in the body; the package travels only as the qualifier.
    expect(sent.map((c) => JSON.parse(c.init.body).datasetName)).toEqual(['sales', 'sales']);
  });

  it('a caller with no package sends no ?package= at all', async () => {
    const { fetchImpl, calls } = makeFetch({ ok: true, body: { rows: [], fields: [] } });
    await adapterWith(fetchImpl).queryDataset('sales', selection);
    const [sent] = datasetCalls(calls);
    expect(new URL(sent.url).search).toBe('');
  });

  it('an inline draft names no saved item, so a package is not sent with it', async () => {
    const { fetchImpl, calls } = makeFetch({ ok: true, body: { rows: [], fields: [] } });
    await adapterWith(fetchImpl).queryDataset(inlineDataset as any, selection, { packageId: 'com.acme.alpha' });
    const [sent] = datasetCalls(calls);
    expect(new URL(sent.url).search).toBe('');
  });

  it('a 409 RESOURCE_CONFLICT is thrown with the server sentence naming every candidate, and never retried bare', async () => {
    const message = 'dataset "sales" is held by 2 packages in this environment and the caller names no package: '
      + 'package "com.acme.alpha", package "com.acme.beta". Nothing picks one of them: address it by its package.';
    const { fetchImpl, calls } = makeFetch({ ok: false, status: 409, body: { code: 'RESOURCE_CONFLICT', message } });
    const adapter = adapterWith(fetchImpl);
    const thrown = await adapter.queryDataset('sales', selection).then(() => null, (e: unknown) => e as Error);
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown?.message).toContain('409');
    expect(thrown?.message).toContain('com.acme.alpha');
    expect(thrown?.message).toContain('com.acme.beta');
    expect(isAnalyticsNotInstalledError(thrown)).toBe(false);
    expect(datasetCalls(calls)).toHaveLength(1);
  });
});

/* -------------------------------------------------------------------------- */
/* objectstack#32165 — `queryDatasetBatch`: several queries, one request each   */
/* package, each query answered exactly as the single door answers it.          */
/* -------------------------------------------------------------------------- */

type WireAnswer = { status: number; body: unknown };

/**
 * A fetch mock serving discovery, the single door and the batch door. `batch`
 * answers one batch request from the queries it carries and its URL.
 */
function makeBatchFetch({ batch, single }: {
  batch?: (queries: Array<Record<string, unknown>>, url: URL) => WireAnswer;
  single?: (body: Record<string, unknown>, url: URL) => WireAnswer;
}) {
  const calls: Array<{ url: string; body?: any }> = [];
  const answer = ({ status, body }: WireAnswer, statusText = '') => ({
    ok: status >= 200 && status < 300, status, statusText, json: async () => body,
  });
  const fetchImpl = vi.fn(async (input: any, init?: any) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/api/v1/discovery')) {
      return answer({ status: 200, body: { success: true, data: { version: 'v1', routes: {} } } }, 'OK');
    }
    const body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ url: url.toString(), body });
    if (url.pathname.endsWith('/analytics/dataset/query/batch')) {
      return answer(batch ? batch(body.queries, url) : { status: 404, body: { success: false, error: { code: 'ROUTE_NOT_FOUND', message: 'Route not found' } } });
    }
    if (url.pathname.endsWith('/analytics/dataset/query')) {
      return answer(single ? single(body, url) : { status: 200, body: { rows: [{ asked: body.datasetName }], fields: [] } });
    }
    return answer({ status: 200, body: {} }, 'OK');
  });
  return { fetchImpl, calls };
}

const batchAdapter = (fetchImpl: unknown) =>
  new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', token: 'tok_b', autoReconnect: false, fetch: fetchImpl as any });
const batchCalls = (calls: Array<{ url: string; body?: any }>) => calls.filter((c) => c.url.includes('/dataset/query/batch'));
const singleCalls = (calls: Array<{ url: string; body?: any }>) => calls.filter((c) => /\/dataset\/query(\?|$)/.test(c.url));
/** Every query answered: `{ data }` carrying the dataset name it asked for. */
const answerAll = (queries: Array<Record<string, unknown>>): WireAnswer => ({
  status: 200,
  body: { success: true, data: { results: queries.map((q) => ({ data: { rows: [{ asked: q.datasetName }], fields: [{ name: 'asked', type: 'string' }], object: 'deal' } })) } },
});

describe('queryDatasetBatch sends several queries as one batch request (objectstack#32165)', () => {
  beforeEach(() => clearSharedDiscoveryCache());

  it('one POST carrying every query, in order, answered per query as the single door answers it', async () => {
    const { fetchImpl, calls } = makeBatchFetch({ batch: answerAll });
    const outcomes = await batchAdapter(fetchImpl).queryDatasetBatch([
      { dataset: 'sales', selection },
      { dataset: 'pipeline', selection: { dimensions: [], measures: ['revenue'] } },
      { dataset: 'sales', selection },
    ]);

    expect(batchCalls(calls)).toHaveLength(1);
    expect(singleCalls(calls)).toHaveLength(0);
    const [sent] = batchCalls(calls);
    expect(sent.url).toBe('http://localhost:3000/api/v1/analytics/dataset/query/batch');
    expect(sent.body).toEqual({ queries: [
      { datasetName: 'sales', selection },
      { datasetName: 'pipeline', selection: { dimensions: [], measures: ['revenue'] } },
      { datasetName: 'sales', selection },
    ] });
    expect(outcomes.map((o) => o.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled']);
    expect(outcomes.map((o) => (o.status === 'fulfilled' ? o.value.rows[0].asked : null))).toEqual(['sales', 'pipeline', 'sales']);
    // The entry's `data` is read exactly as the single door reads its 200 body.
    expect(outcomes[0].status === 'fulfilled' && outcomes[0].value).toEqual({
      rows: [{ asked: 'sales' }], fields: [{ name: 'asked', type: 'string' }], object: 'deal',
      dimensionFields: undefined, drillRawRows: undefined, drillRanges: undefined, drillScopes: undefined, totals: undefined,
    });
  });

  it('a query alone goes through the single door, unchanged', async () => {
    const { fetchImpl, calls } = makeBatchFetch({ batch: answerAll });
    const [only] = await batchAdapter(fetchImpl).queryDatasetBatch([{ dataset: 'sales', selection }], { packageId: 'crm' });
    expect(batchCalls(calls)).toHaveLength(0);
    expect(singleCalls(calls).map((c) => c.url)).toEqual(['http://localhost:3000/api/v1/analytics/dataset/query?package=crm']);
    expect(only.status).toBe('fulfilled');
  });

  it('one request carries one package: named queries go with it, an inline draft goes without', async () => {
    const { fetchImpl, calls } = makeBatchFetch({ batch: answerAll });
    const outcomes = await batchAdapter(fetchImpl).queryDatasetBatch([
      { dataset: 'sales', selection },
      { dataset: inlineDataset as any, selection },
      { dataset: 'pipeline', selection },
      { dataset: { ...inlineDataset, name: 'other' } as any, selection },
    ], { packageId: 'com.acme.alpha' });

    const sent = batchCalls(calls).map((c) => ({ package: new URL(c.url).searchParams.getAll('package'), queries: c.body.queries.length }));
    expect(sent).toEqual([{ package: ['com.acme.alpha'], queries: 2 }, { package: [], queries: 2 }]);
    expect(outcomes.map((o) => o.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled']);
  });

  it('asks the draft world in every query when the caller does', async () => {
    const { fetchImpl, calls } = makeBatchFetch({ batch: answerAll });
    await batchAdapter(fetchImpl).queryDatasetBatch([{ dataset: 'a', selection }, { dataset: 'b', selection }], { previewDrafts: true });
    expect(batchCalls(calls)[0].body.queries.map((q: any) => q.previewDrafts)).toEqual([true, true]);
  });

  it('more queries than DATASET_QUERY_BATCH_MAX_QUERIES go in several requests, answered in the order given', async () => {
    const { fetchImpl, calls } = makeBatchFetch({ batch: answerAll });
    const queries = Array.from({ length: DATASET_QUERY_BATCH_MAX_QUERIES * 2 + 2 }, (_, i) => ({ dataset: `ds_${i}`, selection }));
    const outcomes = await batchAdapter(fetchImpl).queryDatasetBatch(queries);
    expect(batchCalls(calls).map((c) => c.body.queries.length)).toEqual([DATASET_QUERY_BATCH_MAX_QUERIES, DATASET_QUERY_BATCH_MAX_QUERIES, 2]);
    expect(outcomes.map((o) => (o.status === 'fulfilled' ? o.value.rows[0].asked : null))).toEqual(queries.map((q) => q.dataset));
  });
});

describe('queryDatasetBatch: a refused query is refused alone, as the single door refuses it (objectstack#32165)', () => {
  beforeEach(() => clearSharedDiscoveryCache());

  /**
   * Each refusal as the single door answers it, beside the batch entry the
   * batch door writes for it (`DatasetQueryBatchEntrySchema`: a 4xx code
   * outside the vocabulary moves to `declaredCode`; a 5xx arm writes both).
   */
  const REFUSALS: Array<{ name: string; door: WireAnswer; entry: { status: number; error: Record<string, unknown> } }> = [
    { name: 'dataset unknown (404 NOT_FOUND)',
      door: { status: 404, body: { code: 'NOT_FOUND', message: 'Dataset "sales" not found.' } },
      entry: { status: 404, error: { code: 'NOT_FOUND', message: 'Dataset "sales" not found.' } } },
    { name: 'read refused (403 PERMISSION_DENIED)',
      door: { status: 403, body: { code: 'PERMISSION_DENIED', message: 'You may not read deal.' } },
      entry: { status: 403, error: { code: 'PERMISSION_DENIED', message: 'You may not read deal.' } } },
    { name: 'a compile refusal (400 DATASET_INVALID)',
      door: { status: 400, body: { code: 'DATASET_INVALID', message: 'relationship not declared in include' } },
      entry: { status: 400, error: { code: 'DATASET_INVALID', message: 'relationship not declared in include' } } },
    { name: 'a 4xx code outside the vocabulary, demoted by the batch door',
      door: { status: 403, body: { code: 'ACME_POLICY_DENIED', message: 'The Acme policy refuses this read.' } },
      entry: { status: 403, error: { code: 'PERMISSION_DENIED', declaredCode: 'ACME_POLICY_DENIED', message: 'The Acme policy refuses this read.' } } },
    { name: 'a declared 501 the door demoted itself',
      door: { status: 501, body: { code: 'NOT_IMPLEMENTED', declaredCode: 'ACME_ENGINE_OFF', error: 'The engine is off.' } },
      entry: { status: 501, error: { code: 'NOT_IMPLEMENTED', declaredCode: 'ACME_ENGINE_OFF', message: 'The engine is off.' } } },
    { name: 'a 409 RESOURCE_CONFLICT naming the holders',
      door: { status: 409, body: { code: 'RESOURCE_CONFLICT', message: 'dataset "sales" is held by 2 packages: com.acme.alpha, com.acme.beta.' } },
      entry: { status: 409, error: { code: 'RESOURCE_CONFLICT', message: 'dataset "sales" is held by 2 packages: com.acme.alpha, com.acme.beta.' } } },
  ];

  for (const refusal of REFUSALS) {
    it(`${refusal.name}: the same error as the single door, and the sibling is answered`, async () => {
      const viaSingle = makeBatchFetch({ single: () => refusal.door });
      const singleError = await batchAdapter(viaSingle.fetchImpl).queryDataset('sales', selection).then(() => null, (e: unknown) => e as Error);

      const viaBatch = makeBatchFetch({
        batch: (queries) => ({ status: 200, body: { success: true, data: { results: [
          refusal.entry,
          { data: { rows: [{ asked: queries[1].datasetName }], fields: [] } },
        ] } } }),
      });
      const [refused, sibling] = await batchAdapter(viaBatch.fetchImpl).queryDatasetBatch([
        { dataset: 'sales', selection },
        { dataset: 'pipeline', selection },
      ]);

      expect(singleError).toBeInstanceOf(Error);
      expect(refused.status).toBe('rejected');
      const batchError = refused.status === 'rejected' ? (refused.reason as Error) : null;
      expect(batchError?.constructor).toBe(singleError?.constructor);
      expect(batchError?.message).toBe(singleError?.message);
      expect((batchError as { code?: unknown })?.code).toBe((singleError as { code?: unknown })?.code);
      expect(sibling.status === 'fulfilled' && sibling.value.rows).toEqual([{ asked: 'pipeline' }]);
    });
  }
});

describe('queryDatasetBatch: a batch refused whole (objectstack#32165)', () => {
  beforeEach(() => clearSharedDiscoveryCache());
  const two = [{ dataset: 'sales', selection }, { dataset: 'pipeline', selection }];

  it('a server without the batch door: each query goes through the single door, and later calls skip the batch', async () => {
    const { fetchImpl, calls } = makeBatchFetch({});
    const adapter = batchAdapter(fetchImpl);
    const outcomes = await adapter.queryDatasetBatch(two);
    expect(batchCalls(calls)).toHaveLength(1);
    expect(singleCalls(calls)).toHaveLength(2);
    expect(outcomes.map((o) => (o.status === 'fulfilled' ? o.value.rows[0].asked : null))).toEqual(['sales', 'pipeline']);

    await adapter.queryDatasetBatch(two);
    expect(batchCalls(calls)).toHaveLength(1);
    expect(singleCalls(calls)).toHaveLength(4);
  });

  it('a bare 404 no ObjectStack route wrote reads as the batch door absent too', async () => {
    const { fetchImpl, calls } = makeBatchFetch({ batch: () => ({ status: 404, body: { error: 'Not found' } }) });
    const outcomes = await batchAdapter(fetchImpl).queryDatasetBatch(two);
    expect(singleCalls(calls)).toHaveLength(2);
    expect(outcomes.every((o) => o.status === 'fulfilled')).toBe(true);
  });

  it('no analytics service (501 NOT_IMPLEMENTED): every query is refused as the single door refuses it, with no fallback request', async () => {
    const body = { success: false, error: { code: 'NOT_IMPLEMENTED', message: 'Analytics dataset query is not available on this deployment (no analytics service with queryDataset).' } };
    const { fetchImpl, calls } = makeBatchFetch({ batch: () => ({ status: 501, body }) });
    const outcomes = await batchAdapter(fetchImpl).queryDatasetBatch(two);
    expect(singleCalls(calls)).toHaveLength(0);
    for (const outcome of outcomes) {
      expect(outcome.status).toBe('rejected');
      expect(isAnalyticsNotInstalledError(outcome.status === 'rejected' ? outcome.reason : null)).toBe(true);
    }
  });

  it('not signed in (401 UNAUTHENTICATED): every query carries the single door\'s unauthenticated error', async () => {
    const body = { success: false, error: { code: 'UNAUTHENTICATED', message: 'Authentication required.' } };
    const viaSingle = makeBatchFetch({ single: () => ({ status: 401, body }) });
    const singleError = await batchAdapter(viaSingle.fetchImpl).queryDataset('sales', selection).then(() => null, (e: unknown) => e as Error);
    const { fetchImpl } = makeBatchFetch({ batch: () => ({ status: 401, body }) });
    const outcomes = await batchAdapter(fetchImpl).queryDatasetBatch(two);
    for (const outcome of outcomes) {
      const reason = outcome.status === 'rejected' ? (outcome.reason as Error) : null;
      expect(reason?.constructor).toBe(singleError?.constructor);
      expect(reason?.message).toBe(singleError?.message);
    }
  });

  it('an answer that does not carry one result per query refuses every query loudly', async () => {
    const { fetchImpl } = makeBatchFetch({ batch: () => ({ status: 200, body: { success: true, data: { results: [] } } }) });
    const outcomes = await batchAdapter(fetchImpl).queryDatasetBatch(two);
    for (const outcome of outcomes) {
      expect(outcome.status).toBe('rejected');
      expect(String(outcome.status === 'rejected' && (outcome.reason as Error).message)).toMatch(/0 results for 2 queries/);
    }
  });

  it('a request that fails in transit refuses every query it carried with that failure', async () => {
    const failure = new TypeError('Failed to fetch');
    const { fetchImpl } = makeBatchFetch({ batch: () => { throw failure; } });
    const outcomes = await batchAdapter(fetchImpl).queryDatasetBatch(two);
    expect(outcomes).toEqual([{ status: 'rejected', reason: failure }, { status: 'rejected', reason: failure }]);
  });
});

/* -------------------------------------------------------------------------- */
/* The caller arm (ADR-0150 D3): the referencing item's package is sent as     */
/* `?callerPackage=`, and the server resolves the name for that reader.        */
/* -------------------------------------------------------------------------- */

describe('queryDataset and queryDatasetBatch send the reader\'s package as ?callerPackage= (ADR-0150 D3)', () => {
  beforeEach(() => clearSharedDiscoveryCache());

  /** A server that resolves `sales` by D3: alpha depends on core, which holds it; beta holds its own. */
  const resolvingServer = (callerPackage: string | null): WireAnswer => {
    if (callerPackage === 'com.acme.alpha') return { status: 200, body: { rows: [{ from: 'com.acme.core' }], fields: [] } };
    if (callerPackage === 'com.acme.beta') return { status: 200, body: { rows: [{ from: 'com.acme.beta' }], fields: [] } };
    return {
      status: 409,
      body: { success: false, error: { code: 'RESOURCE_CONFLICT', message: 'dataset "sales" is held by 2 packages: package "com.acme.beta", package "com.acme.core".' } },
    };
  };

  it('the single door sends the caller arm, never the exact qualifier, and a dependency\'s dataset is answered', async () => {
    const { fetchImpl, calls } = makeBatchFetch({ single: (_body, url) => resolvingServer(url.searchParams.get('callerPackage')) });
    const answer = await batchAdapter(fetchImpl).queryDataset('sales', selection, { callerPackage: 'com.acme.alpha' });
    const [sent] = singleCalls(calls);
    expect(new URL(sent.url).searchParams.getAll('callerPackage')).toEqual(['com.acme.alpha']);
    expect(new URL(sent.url).searchParams.getAll('package')).toEqual([]);
    expect(sent.body.datasetName).toBe('sales');
    expect(answer.rows).toEqual([{ from: 'com.acme.core' }]);
  });

  it('CONTROL: no caller package, an empty one, or an inline draft sends no package parameter at all', async () => {
    const { fetchImpl, calls } = makeBatchFetch({});
    const adapter = batchAdapter(fetchImpl);
    await adapter.queryDataset('sales', selection);
    await adapter.queryDataset('sales', selection, { callerPackage: '' });
    await adapter.queryDataset(inlineDataset as any, selection, { callerPackage: 'com.acme.alpha' });
    expect(singleCalls(calls).map((c) => new URL(c.url).search)).toEqual(['', '', '']);
  });

  it('a 409 for the caller is thrown with the server\'s sentence and never retried bare', async () => {
    const { fetchImpl, calls } = makeBatchFetch({ single: () => resolvingServer(null) });
    const thrown = await batchAdapter(fetchImpl).queryDataset('sales', selection, { callerPackage: 'com.acme.gamma' })
      .then(() => null, (e: unknown) => e as Error);
    expect(thrown?.message).toContain('409');
    expect(thrown?.message).toContain('com.acme.core');
    expect(singleCalls(calls).map((c) => new URL(c.url).searchParams.get('callerPackage'))).toEqual(['com.acme.gamma']);
  });

  it('the batch door carries the caller on its URL; an inline draft goes in its own request without it', async () => {
    const { fetchImpl, calls } = makeBatchFetch({ batch: answerAll });
    const outcomes = await batchAdapter(fetchImpl).queryDatasetBatch([
      { dataset: 'sales', selection },
      { dataset: inlineDataset as any, selection },
      { dataset: 'pipeline', selection },
      { dataset: { ...inlineDataset, name: 'other' } as any, selection },
    ], { callerPackage: 'com.acme.alpha' });
    const sent = batchCalls(calls).map((c) => {
      const params = new URL(c.url).searchParams;
      return { callerPackage: params.getAll('callerPackage'), package: params.getAll('package'), queries: c.body.queries.length };
    });
    expect(sent).toEqual([
      { callerPackage: ['com.acme.alpha'], package: [], queries: 2 },
      { callerPackage: [], package: [], queries: 2 },
    ]);
    expect(outcomes.map((o) => o.status)).toEqual(['fulfilled', 'fulfilled', 'fulfilled', 'fulfilled']);
  });

  it('a batch query alone in its request goes through the single door with the caller arm', async () => {
    const { fetchImpl, calls } = makeBatchFetch({ batch: answerAll });
    await batchAdapter(fetchImpl).queryDatasetBatch([{ dataset: 'sales', selection }], { callerPackage: 'com.acme.alpha' });
    expect(batchCalls(calls)).toHaveLength(0);
    expect(singleCalls(calls).map((c) => c.url)).toEqual(['http://localhost:3000/api/v1/analytics/dataset/query?callerPackage=com.acme.alpha']);
  });

  it('a server without the batch door answers each query by the single door, still with the caller arm', async () => {
    const { fetchImpl, calls } = makeBatchFetch({ single: (_body, url) => resolvingServer(url.searchParams.get('callerPackage')) });
    const outcomes = await batchAdapter(fetchImpl).queryDatasetBatch(
      [{ dataset: 'sales', selection }, { dataset: 'sales', selection }],
      { callerPackage: 'com.acme.beta' },
    );
    expect(singleCalls(calls).map((c) => new URL(c.url).searchParams.get('callerPackage'))).toEqual(['com.acme.beta', 'com.acme.beta']);
    expect(outcomes.map((o) => (o.status === 'fulfilled' ? o.value.rows[0].from : null))).toEqual(['com.acme.beta', 'com.acme.beta']);
  });
});

describe('queryDataset passes the totals\' stored values through (objectstack#44356)', () => {
  beforeEach(() => clearSharedDiscoveryCache());

  async function answer(body: Record<string, unknown>) {
    const { fetchImpl } = makeFetch({
      ok: true,
      body: {
        rows: [{ region: 'North', revenue: 1 }, { region: 'North', revenue: 2 }],
        fields: [{ name: 'revenue', type: 'number' }],
        drillRawRows: [{ region: 'r1' }, { region: 'r2' }],
        totals: [{ dimensions: ['region'], rows: [{ region: 'North', revenue: 1 }, { region: 'North', revenue: 2 }] }],
        ...body,
      },
    });
    const adapter = new ObjectStackAdapter({ baseUrl: 'http://localhost:3000', autoReconnect: false, fetch: fetchImpl as any });
    return adapter.queryDataset(inlineDataset as any, { dimensions: ['region'], measures: ['revenue'] } as any);
  }

  it('keeps drillRawTotals as sent, and leaves it out when the server sends none', async () => {
    const drillRawTotals = [[{ region: 'r1' }, { region: 'r2' }]];
    expect((await answer({ drillRawTotals })).drillRawTotals).toEqual(drillRawTotals);
    expect((await answer({})).drillRawTotals).toBeUndefined();
  });
});
