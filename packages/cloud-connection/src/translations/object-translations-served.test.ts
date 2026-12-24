// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The object translations reach the reader, not only the bundle: on a real
 * kernel, `GET /api/v1/meta/object/NAME` — the read the Console's lists, object
 * pickers and permission matrix make — answers the Chinese label. Each plugin
 * is booted without the other, because either may be mounted alone, and then
 * both together, where the bundle is loaded twice.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// The plugin reaches `@objectstack/runtime` through a lazy `import()`; its first
// load is paid here, at module top, never inside a clocked `it`.
import '@objectstack/runtime';
import { ObjectKernel, createMemoryI18n, type Plugin } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SysMember, SysUser } from '@objectstack/platform-objects';
import { securityObjects } from '@objectstack/plugin-security';
import { createRestApiPlugin } from '@objectstack/rest';
import { CloudConnectionPlugin } from '../cloud-connection-plugin.js';
import { MarketplaceInstallLocalPlugin } from '../marketplace-install-local-plugin.js';
import './index.js';

type Handler = (req: unknown, res: unknown) => Promise<void>;

const kernels: ObjectKernel[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const k of kernels.splice(0)) if (k.getState() === 'running') await k.shutdown();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'cc-i18n-'));
  dirs.push(d);
  return d;
};
const cloudConnection = () => new CloudConnectionPlugin({ singleEnvironment: true, controlPlaneUrl: 'off', credentialPath: join(tempDir(), 'cc.json') });
const installLocal = () => new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: tempDir() });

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

/** A running kernel with the given plugins; answers the metadata read of one object in one language. */
async function boot(...plugins: Array<CloudConnectionPlugin | MarketplaceInstallLocalPlugin>) {
  // Several replicas over Redis: the only composition that registers the credential object.
  vi.stubEnv('OS_CLUSTER_REPLICAS', '2');
  const routes = new Map<string, Handler>();
  const route = (method: string) => (path: string, handler: Handler) => { routes.set(`${method} ${path}`, handler); };
  const http = { get: route('GET'), post: route('POST'), put: route('PUT'), patch: route('PATCH'), delete: route('DELETE'), use: () => {} };
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
  kernels.push(kernel);
  await kernel.use({
    name: 'test.host',
    version: '1.0.0',
    init: async (ctx) => {
      ctx.registerService('http.server', http);
      ctx.registerService('i18n', createMemoryI18n());
      ctx.registerService('cluster', { driver: 'redis', nodeId: 'n1' });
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
  for (const p of plugins) await kernel.use(p as unknown as Plugin);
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

describe('the console reads the two objects in its own language', () => {
  it('sys_unmanaged_copy, with only the install-local plugin mounted', async () => {
    const read = await boot(installLocal());
    const zh = await read('sys_unmanaged_copy', 'zh-CN');
    expect(zh.status, JSON.stringify(zh.body)).toBe(200);
    expect(zh.body.item).toMatchObject({ label: '非托管副本', fields: { copied_at: { label: '复制时间' } } });
    expect((await read('sys_unmanaged_copy', 'en')).body.item.label).toBe('Unmanaged Copy');
  });

  it('sys_cloud_binding_credential, with only the cloud connection plugin mounted', async () => {
    const read = await boot(cloudConnection());
    const zh = await read('sys_cloud_binding_credential', 'zh-CN');
    expect(zh.status, JSON.stringify(zh.body)).toBe(200);
    expect(zh.body.item).toMatchObject({ label: '云连接凭据', fields: { runtime_id: { label: '运行时 ID' } } });
    expect((await read('sys_cloud_binding_credential', 'en')).body.item.label).toBe('Cloud Binding Credential');
  });

  it('both, with both mounted and the bundle loaded twice', async () => {
    const read = await boot(cloudConnection(), installLocal());
    expect((await read('sys_unmanaged_copy', 'ja-JP')).body.item.label).toBe('アンマネージドコピー');
    expect((await read('sys_cloud_binding_credential', 'ja-JP')).body.item.label).toBe('クラウド接続の資格情報');
  });
});
