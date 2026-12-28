// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The analytics door does not evaluate a stored metadata table's body or
 * content-hash columns (`storedMetadataBodyAnalyticsRefusal`). The rule holds
 * for a nested-relation condition that reaches the table from another object:
 * the engine evaluates such a condition on the related object, so the columns
 * it names there are judged as a member of the table's own is.
 *
 * Measured on the shipped composition: the real security layer and
 * `AnalyticsServicePlugin` over a real `ObjectQL` on a real `SqlDriver`, once
 * per strategy, at the cube read
 * (`AnalyticsService.query`, what `POST /api/v1/analytics/query` relays) and
 * at the dataset door (`POST /api/v1/analytics/dataset/query`, the caller's
 * filter as `selection.runtimeFilter`). Each refused condition is asked with a
 * text the stored row holds and with one it does not: the answer is the same
 * refusal. The object that holds the lookup is registered with the engine
 * directly: the authoring rules refuse such a lookup (#24677), and the door
 * does not rely on that.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { FilterCondition } from '@objectstack/spec/data';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMetadataObject } from '@objectstack/metadata-core';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { AnalyticsServicePlugin, type AnalyticsService } from '@objectstack/service-analytics';
import { RestServer } from './rest-server';
import { installDefaultOrganization } from './default-organization.testkit.js';

const NOTE = 'rest_an_smr_note';
const SYS_CTX = { isSystem: true, userId: 'usr_system' };
const MEMBER_SET = PermissionSetSchema.parse({
  name: 'member_default',
  label: 'Member',
  objects: { '*': { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true } },
});
const MEMBER_CTX = { userId: 'usr_member', positions: [], permissions: [MEMBER_SET.name], posture: 'MEMBER' };
const HELD = 'AN-SMR-HELD-LABEL';
const ABSENT = 'AN-SMR-ABSENT';
const HASH = 'sha256:an-smr-now';

const DATASET = {
  name: 'smr_inline',
  label: 'Stored metadata relation inline',
  object: NOTE,
  dimensions: [{ name: 'title_dim', field: 'title', type: 'string' }],
  measures: [{ name: 'row_count', aggregate: 'count' }],
};

const quiet: any = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };

function makeRes() {
  const res: any = {
    statusCode: 200,
    body: undefined as any,
    header: () => res,
    status: (code: number) => { res.statusCode = code; return res; },
    json: (body: unknown) => { res.body = body; return res; },
    end: () => res,
  };
  return res;
}

type Thrown = { code?: string; status?: number; statusCode?: number; object?: string; field?: string } | null;

interface Harness {
  engine: ObjectQL;
  analytics: AnalyticsService;
  dataset: (runtimeFilter: FilterCondition) => Promise<{ status: number; body: any }>;
}

async function boot(caps?: 'objectql'): Promise<Harness> {
  const engine = new ObjectQL({ logger: quiet } as any);
  engine.registerDriver(
    new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } as any),
    true,
  );
  await engine.init();
  engine.registry.registerObject(SysMetadataObject as any, 'test-package');
  engine.registerApp({
    id: 'com.objectstack.qa.analytics-stored-metadata-relation',
    name: 'Analytics stored metadata relation',
    version: '1.0.0',
    type: 'plugin',
    scope: 'system',
    objects: [{
      name: NOTE,
      label: 'Note',
      sharingModel: 'public_read_write',
      fields: {
        title: { name: 'title', type: 'text' },
        item: { name: 'item', type: 'lookup', reference: 'sys_metadata' },
      },
    }],
  } as never);
  await engine.syncSchemas();
  await installDefaultOrganization(engine);
  vi.spyOn((engine as unknown as { logger: { warn: () => void } }).logger, 'warn').mockImplementation(() => undefined);

  await engine.insert('sys_metadata', {
    id: 'row_view', type: 'view', name: 'an_smr_view', state: 'active', scope: 'platform', package_id: null,
    checksum: HASH, metadata: JSON.stringify({ name: 'an_smr_view', label: HELD }),
  }, { context: SYS_CTX } as never);
  await engine.insert(NOTE, [
    { id: 'n1', title: 'about the view', item: 'row_view' },
    { id: 'n2', title: 'about nothing' },
  ], { context: SYS_CTX } as never);

  const services: Record<string, unknown> = {
    manifest: { register: vi.fn() },
    objectql: engine,
    data: engine,
    metadata: {
      get: async (type: string, name: string) =>
        (type === 'permission' ? [MEMBER_SET].find((set: any) => set?.name === name) : engine.getSchema(name)) ?? null,
      list: async () => [MEMBER_SET],
    },
  };
  const ctx: any = {
    logger: quiet,
    hook: () => {},
    registerService: (name: string, svc: unknown) => { services[name] = svc; },
    replaceService: (name: string, svc: unknown) => { services[name] = svc; },
    getService: (name: string) => {
      if (!(name in services)) throw new Error(`service not registered: ${name}`);
      return services[name];
    },
  };
  const security = new SecurityPlugin({ fallbackPermissionSet: 'member_default' });
  await security.init(ctx);
  await security.start(ctx);
  await new AnalyticsServicePlugin({
    ...(caps === 'objectql' ? { queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }) } : {}),
  }).init(ctx);
  const analytics = services.analytics as AnalyticsService;

  const noop = () => {};
  const server = { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
  const protocol = { getDiscovery: async () => ({ version: 'v0', routes: { data: '', metadata: '' } }), getMetaTypes: async () => [], getMetaItems: async () => [] };
  const rest = new RestServer(
    server as any, protocol as any, { api: { requireAuth: false } } as any,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined,
    async () => analytics,
  );
  (rest as any).resolveExecCtx = async () => MEMBER_CTX;
  rest.registerRoutes();
  const route = rest.getRoutes().find((r: any) => r.method === 'POST' && r.path === '/api/v1/analytics/dataset/query');
  expect(route).toBeDefined();
  const dataset = async (runtimeFilter: FilterCondition) => {
    const res = makeRes();
    const body = JSON.parse(JSON.stringify({ dataset: DATASET, selection: { measures: ['row_count'], dimensions: ['title_dim'], runtimeFilter } }));
    await route!.handler({ method: 'POST', params: {}, headers: {}, body, query: {} } as any, res);
    return { status: res.statusCode, body: res.body };
  };
  return { engine, analytics, dataset };
}

/** Each condition that evaluates a family column beneath the lookup, for a given text. */
const REACHING: ReadonlyArray<readonly [string, string, (text: string) => FilterCondition]> = [
  ['the body column', 'metadata', (text) => ({ item: { metadata: { $contains: text } } })],
  ['the body column under $or', 'metadata', (text) => ({ $or: [{ title: 'x' }, { item: { metadata: { $contains: text } } }] })],
  ['the content hash', 'checksum', (text) => ({ item: { checksum: text === HELD ? HASH : 'sha256:other' } })],
];

for (const strategy of ['native', 'objectql'] as const) {
  describe(`a nested-relation condition into a stored metadata table at the analytics faces — ${strategy} composition`, () => {
    let h: Harness;

    beforeAll(async () => {
      h = await boot(strategy === 'objectql' ? 'objectql' : undefined);
    }, 60_000);

    afterAll(async () => {
      try { await h?.engine.destroy(); } catch { /* noop */ }
    });

    const cube = (where: FilterCondition) =>
      h.analytics.query({ cube: NOTE, measures: ['count'], dimensions: ['title'], where } as never, MEMBER_CTX as never).then(
        (r) => ({ titles: r.rows.map((row: Record<string, unknown>) => String(row.title)).sort() }),
        (e: Thrown) => ({ refused: { code: e?.code, status: e?.status ?? e?.statusCode, object: e?.object, field: e?.field } }),
      );

    it('CONTROL a condition by a scalar column of the stored table beneath the lookup is answered at both faces', async () => {
      expect(await cube({ item: { type: 'view' } })).toEqual({ titles: ['about the view'] });
      const ds = await h.dataset({ item: { type: 'view' } });
      expect(ds.status, JSON.stringify(ds.body)).toBe(200);
      expect(ds.body.rows.map((row: Record<string, unknown>) => row.title_dim)).toEqual(['about the view']);
    });

    for (const [label, column, build] of REACHING) {
      it(`a condition by ${label} beneath the lookup is refused at both faces, for a held text and an absent one`, async () => {
        for (const text of [HELD, ABSENT]) {
          expect(await cube(build(text)), `${text}: the cube read`).toEqual({
            refused: { code: 'INVALID_FIELD', status: 400, object: 'sys_metadata', field: column },
          });
          const ds = await h.dataset(build(text));
          expect(ds.status, `${text}: the dataset door ${JSON.stringify(ds.body)}`).toBe(400);
          expect(ds.body, text).toMatchObject({ code: 'INVALID_FIELD' });
          expect(JSON.stringify(ds.body), text).toContain(`'sys_metadata' by '${column}'`);
        }
      });
    }
  });
}
