// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The object translations reach the reader, not only the bundle: on a real
 * kernel, `GET /api/v1/meta/object/NAME` — the read the Console's object
 * pickers and permission matrix make — answers the Chinese label. Booted once
 * per place the plugin registers its objects in: with the run objects, and
 * alone under `suspendedRunStore: 'memory'`.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectKernel, createMemoryI18n, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SysMember, SysUser } from '@objectstack/platform-objects';
import { securityObjects } from '@objectstack/plugin-security';
import { createRestApiPlugin } from '@objectstack/rest';
import { AutomationServicePlugin, type AutomationServicePluginOptions } from '../plugin.js';
import { contributeObjectTranslations } from './contribute.js';
// Reached through a lazy `import()`; its first load is paid here, never inside a clocked `it`.
import { AutomationTranslations } from './index.js';

type Handler = (req: unknown, res: unknown) => Promise<void>;

let kernel: ObjectKernel | undefined;
afterEach(async () => {
  if (kernel?.getState() === 'running') await kernel.shutdown();
  kernel = undefined;
});

/** A store with no row in it: the reader holds no grant, and the answers come from the registry. */
const EMPTY_STORE = {
  name: 'empty-store',
  version: '0.0.0',
  supports: {},
  connect: async () => undefined,
  disconnect: async () => undefined,
  syncSchema: async () => undefined,
  find: async () => [],
  findOne: async () => null,
  count: async () => 0,
};

/** A running kernel with the automation service; answers the metadata read of one object in one language. */
async function boot(options: AutomationServicePluginOptions, ...more: Plugin[]) {
  const routes = new Map<string, Handler>();
  const route = (method: string) => (path: string, handler: Handler) => { routes.set(`${method} ${path}`, handler); };
  const http = { get: route('GET'), post: route('POST'), put: route('PUT'), patch: route('PATCH'), delete: route('DELETE'), use: () => {} };
  kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
  await kernel.use({
    name: 'test.host',
    version: '1.0.0',
    init: async (ctx) => {
      ctx.registerService('http.server', http);
      ctx.registerService('i18n', createMemoryI18n());
      // The metadata door refuses an anonymous reader, so every read here is a signed-in person's.
      ctx.registerService('auth', { api: { getSession: async () => ({ user: { id: 'u_1' }, session: { id: 's_1' } }) } });
    },
  } as Plugin);
  await kernel.use(new ObjectQLPlugin());
  await kernel.use({
    name: 'test.identity',
    version: '1.0.0',
    dependencies: ['com.objectstack.engine.objectql'],
    init: async (ctx) => {
      ctx.getService<ObjectQL>('objectql').registerDriver(EMPTY_STORE as never, true);
      ctx.getService<{ register(m: unknown): void }>('manifest').register({
        id: 'test.identity', namespace: 'sys', version: '1.0.0', type: 'plugin', scope: 'system', name: 'Identity', objects: [SysUser, SysMember, ...securityObjects],
      });
    },
  } as Plugin);
  await kernel.use(new AutomationServicePlugin(options));
  for (const p of more) await kernel.use(p);
  await kernel.use(createRestApiPlugin());
  await kernel.bootstrap();
  return async (name: string, locale: string) => {
    const answer = { status: 200, body: undefined as any };
    const res: Record<string, unknown> = {
      status: (s: number) => { answer.status = s; return res; },
      json: (b: unknown) => { answer.body = b; return res; },
      header: () => res,
      setHeader: () => res,
      send: (b: unknown) => { answer.body = b; return res; },
      end: () => res,
    };
    await routes.get('GET /api/v1/meta/:type/:name')!(
      { method: 'GET', url: `/api/v1/meta/object/${name}`, params: { type: 'object', name }, query: {}, headers: { 'accept-language': locale } },
      res,
    );
    return answer;
  };
}

const ALWAYS_REGISTERED = [
  { name: 'sys_connector_connection', en: 'Connector Connection', zh: '连接器连接', fields: { refresh_token: { label: '刷新令牌' } } },
  { name: 'sys_connector_credential', en: 'Connector Credential', zh: '连接器凭据', fields: { ref: { label: '凭据引用' } } },
  { name: 'sys_flow_credential', en: 'Flow Credential', zh: '流程凭据', fields: { credential_key: { label: '凭据键' } } },
  { name: 'sys_sync_run', en: 'Sync Run', zh: '同步运行', fields: { status: { label: '状态', options: expect.arrayContaining([expect.objectContaining({ value: 'degraded', label: '降级' })]) } } },
];
/** Registered only with the durable run store. */
const RUN_OBJECTS = [
  { name: 'sys_automation_run', en: 'Automation Run', zh: '自动化运行', fields: { status: { label: '状态', options: expect.arrayContaining([expect.objectContaining({ value: 'paused', label: '已暂停' })]) } } },
  { name: 'sys_flow_dispatch', en: 'Flow Dispatch', zh: '流程派发记录', fields: { dispatched_at: { label: '派发时间' } } },
];
const OBJECTS = [...ALWAYS_REGISTERED, ...RUN_OBJECTS];

describe('the console reads the objects of this package in its own language', () => {
  it.each([
    ['with the run objects', {}, OBJECTS, []],
    ["without them, under suspendedRunStore: 'memory'", { suspendedRunStore: 'memory' }, ALWAYS_REGISTERED, RUN_OBJECTS],
  ] as ReadonlyArray<readonly [string, AutomationServicePluginOptions, typeof OBJECTS, typeof OBJECTS]>)('registered %s', async (_where, options, served, absent) => {
    const read = await boot(options);
    for (const o of absent) expect((await read(o.name, 'zh-CN')).status, o.name).toBe(404);
    for (const o of served) {
      const zh = await read(o.name, 'zh-CN');
      expect(zh.status, JSON.stringify(zh.body)).toBe(200);
      expect(zh.body.item).toMatchObject({ label: o.zh, fields: o.fields });
      expect((await read(o.name, 'en')).body.item.label).toBe(o.en);
    }
  });

  it('in every language the package ships', async () => {
    const read = await boot({});
    const languages = Object.entries(AutomationTranslations).filter(([locale]) => locale !== 'en');
    expect(languages).toHaveLength(10);
    for (const [locale, bundle] of languages) {
      for (const o of OBJECTS) {
        const { label, description } = bundle.objects![o.name]!;
        expect(label, `${locale} ${o.name}`).not.toBe(o.en);
        expect((await read(o.name, locale)).body.item, `${locale} ${o.name}`).toMatchObject({ label, description });
      }
    }
  });

  it('with the bundle loaded twice', async () => {
    const read = await boot({}, { name: 'test.second-load', version: '1.0.0', init: async (ctx: PluginContext) => contributeObjectTranslations(ctx) });
    for (const o of OBJECTS) expect((await read(o.name, 'zh-CN')).body.item.label).toBe(o.zh);
  });
});
