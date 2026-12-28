// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43611, ADR-0150 D3/D5] `GET /meta/TYPE/NAME?package=APP` answers APP's own
 * item beside a stored item of that name that belongs to no app, wherever the
 * two apps that ship the name come from: the booted artifact, or an install on
 * the running server, before and after a restart.
 *
 * FROM (origin/main 6d5da653c, this rig, both kernels, both install orders):
 * with BOTH apps installed on the running server the stored doc answered at
 * both addresses, under the named app's `_packageId`. The metadata service
 * holds the booted artifact's items alone, so it held no copy of either app's
 * doc, and the by-name read asked the named app's own slot only where the
 * service had answered another app's copy. A `form` did the same.
 *
 * [#43916] A `form` is sealed as an app, a page, a dataset, a book and a
 * mapping are: beside an installed app's own form of the name no read serves
 * the package-less row, on either kernel. An app that ships no form of the
 * name is refused (`409`), and the read naming no app answers the form of the
 * app registered first.
 *
 * CONTROLS, green before the change too: one app in the booted artifact; the
 * read naming no app; an app that ships no item of the name; a `view`, whose
 * package-less row is the app's customization and keeps answering; a
 * disabled app.
 *
 * The rig is the kernel `createStandaloneStack` composes for a compiled
 * artifact, over a SQLite file, with the dispatcher's own route. An install
 * registers through the `manifest` service, as the install door does, and
 * again on `kernel:ready` at each later boot, as its rehydrate does.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { resolveThrownHttpError } from '@objectstack/types';
import { HttpDispatcher } from './http-dispatcher.js';
import { AppPlugin } from './app-plugin.js';
import { loadArtifactBundle } from './load-artifact-bundle.js';

const CALLER = { userId: 'u_admin', tenantId: 'org_qa', isSystem: false, positions: [], permissions: [], systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] };
const HOST = 'com.qa.host';
const ALPHA = 'com.qa.alpha';
const BETA = 'com.qa.beta';
/** Installed, and ships no item of the name. */
const GAMMA = 'com.qa.gamma';
const LIMIT = 60_000;

type Type = 'doc' | 'form' | 'view';
type Row = Record<string, unknown>;
const KEY: Record<Type, string> = { doc: 'docs', form: 'forms', view: 'views' };
const NAME: Record<Type, string> = { doc: 'qa_shared', form: 'qa_shared.simple', view: 'qa_shared' };
const short = (id: string) => id.split('.').pop()!;

function item(type: Type, label: string): Row {
  if (type === 'doc') return { name: NAME.doc, label, content: `# ${label}` };
  if (type === 'form') return { name: NAME.form, label, object: 'qa_shared', type: 'simple', sections: [] };
  return { name: NAME.view, label, list: { label, type: 'grid', data: { provider: 'object', object: 'qa_shared' }, columns: [{ field: 'name' }] } };
}

const manifestOf = (id: string, type: Type, ships: readonly string[]) => ({
  id, name: short(id), namespace: short(id), version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
  ...(ships.includes(id) ? { [KEY[type]]: [item(type, `${short(id)} own`)] } : {}),
});

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const undo of cleanup.splice(0).reverse()) await undo(); });

interface Apps { type: Type; booted?: readonly string[]; ships?: readonly string[] }

/** One boot over `root`'s database: `booted` in the compiled artifact, `rehydrated` installed at an earlier boot. */
async function boot(root: string, env: string | undefined, apps: Apps, rehydrated: readonly string[] = []) {
  const { type, booted = [], ships = [ALPHA, BETA] } = apps;
  const engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(root, 'db.sqlite') }, useNullAsDefault: true }) as never, true);
  const artifact = join(root, 'objectstack.json');
  const host = { id: HOST, name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };
  writeFileSync(artifact, JSON.stringify({
    manifest: host, objects: [], views: [], apps: [], flows: [], requires: [],
    packages: [{ manifest: host }, ...[GAMMA, ...booted].map((id) => ({ manifest: manifestOf(id, type, ships) }))],
  }));
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root } as never));
  await kernel.use(new ObjectQLPlugin({ ql: engine, ...(env === undefined ? {} : { environmentId: env, hydrateMetadataFromDb: true }) }));
  await kernel.use(new AppPlugin(await loadArtifactBundle(artifact, { tag: '[#43611 rig]', unwrapEnvelope: true }), undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
  const install = async (id: string) => {
    await kernel.getService<{ register(m: unknown, o: { source: string }): Promise<void> | void }>('manifest').register(manifestOf(id, type, ships), { source: 'marketplace' });
  };
  await kernel.use({
    name: 'qa.43611.rehydrate',
    dependencies: ['com.objectstack.engine.objectql'],
    init: async (ctx: PluginContext) => { ctx.hook('kernel:ready', async () => { for (const id of rehydrated) await install(id); }); },
  });
  await kernel.bootstrap();
  await engine.syncSchemas();
  let up = true;
  const stop = async () => { if (up) { up = false; await kernel.shutdown(); } };
  cleanup.push(stop);
  const dispatcher = new HttpDispatcher(kernel as never, undefined, { enforceProjectMembership: false });
  (dispatcher as unknown as { timedResolveExecutionContext: unknown }).timedResolveExecutionContext = async () => ({ ...CALLER });

  /** `LABEL@PACKAGE` of the item the route answers (`-`: no package), or a refusal's status and code. */
  const read = async (packageId?: string): Promise<string> => {
    const path = `/meta/${type}/${NAME[type]}`;
    try {
      const out = await dispatcher.dispatch('GET', path, undefined, packageId ? { package: packageId } : {}, { request: new Request(`http://localhost/api/v1${path}`) } as never, '/api/v1') as { response?: { status: number; body?: { data?: { item?: Row & { list?: Row } }; error?: { code?: string } } } };
      if (out.response?.status !== 200) return `${out.response?.status} ${out.response?.body?.error?.code}`;
      const served = out.response.body?.data?.item;
      return `${served?.list?.label ?? served?.label}@${typeof served?._packageId === 'string' ? short(served._packageId) : '-'}`;
    } catch (error) {
      const thrown = resolveThrownHttpError(error);
      return `${thrown.status} ${thrown.code}`;
    }
  };
  const table = async () => ({ alpha: await read(ALPHA), beta: await read(BETA), gamma: await read(GAMMA), none: await read() });
  return { engine, install, stop, table };
}

/** The apps of `apps` that install on the running server, in order, after a boot whose database holds a package-less row. */
async function runThenRestart(env: string | undefined, apps: Apps, installs: readonly string[]) {
  const root = mkdtempSync(join(tmpdir(), 'os-43611-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const first = await boot(root, env, apps);
  await first.engine.insert('sys_metadata', {
    type: apps.type, name: NAME[apps.type], namespace: 'default', package_id: null, scope: 'platform', strategy: 'merge', state: 'active', version: 1,
    metadata: JSON.stringify(item(apps.type, 'stored')),
  }, { context: { isSystem: true } } as never);
  await first.stop();

  const server = await boot(root, env, apps);
  for (const id of installs) await server.install(id);
  const running = await server.table();
  await server.stop();
  const restarted = await boot(root, env, apps, installs);
  return { running, restart: await restarted.table(), restarted };
}

const KERNELS = [
  { kernel: 'a kernel with no environment', env: undefined },
  { kernel: 'a kernel with an environment', env: 'env_local' },
] as const;
const ORDERS = [{ order: 'alpha first', installs: [ALPHA, BETA] }, { order: 'beta first', installs: [BETA, ALPHA] }] as const;

describe.each(KERNELS)('[#43611] a by-name read naming an app, beside a stored item of no app: $kernel', ({ env }) => {
  it.each(ORDERS)('doc, both apps installed on the running server, $order: each address answers that app\'s own doc, at once and after a restart', async ({ installs }) => {
    const { running, restart, restarted } = await runThenRestart(env, { type: 'doc' }, installs);
    // An app that ships no doc of the name reads what it read before: the
    // stored doc, under the app installed first.
    const expected = { alpha: 'alpha own@alpha', beta: 'beta own@beta', gamma: `stored@${short(installs[0])}`, none: 'stored@-' };
    expect({ running, restart }).toEqual({ running: expected, restart: expected });

    // One of the two disabled: its own address answers nothing, and the other app's doc answers.
    restarted.engine.registry.disablePackage(BETA);
    expect(await restarted.table()).toEqual({ alpha: 'alpha own@alpha', beta: '404 RESOURCE_NOT_FOUND', gamma: '409 RESOURCE_CONFLICT', none: 'alpha own@alpha' });
  }, LIMIT);

  it.each([
    { from: 'alpha in the booted artifact, beta installed', booted: [ALPHA], installs: [BETA] },
    { from: 'both in the booted artifact', booted: [ALPHA, BETA], installs: [] },
  ])('CONTROL doc, $from: the same answers', async ({ booted, installs }) => {
    const { running, restart } = await runThenRestart(env, { type: 'doc', booted }, installs);
    const expected = { alpha: 'alpha own@alpha', beta: 'beta own@beta', gamma: 'stored@alpha', none: 'stored@-' };
    expect({ running, restart }).toEqual({ running: expected, restart: expected });
  }, LIMIT);

  it('doc, both apps installed, beside a doc registered in code with no app: each address answers its own', async () => {
    const root = mkdtempSync(join(tmpdir(), 'os-43611-'));
    cleanup.push(() => rmSync(root, { recursive: true, force: true }));
    const server = await boot(root, env, { type: 'doc' }, [ALPHA, BETA]);
    server.engine.registry.registerItem('doc', item('doc', 'code') as never, 'name' as never);
    expect(await server.table()).toEqual({ alpha: 'alpha own@alpha', beta: 'beta own@beta', gamma: 'code@alpha', none: 'code@-' });
  }, LIMIT);

  it.each(ORDERS)('CONTROL view, both apps installed on the running server, $order: the package-less row is each app\'s customization and keeps answering', async ({ installs }) => {
    const { running, restart } = await runThenRestart(env, { type: 'view' }, installs);
    for (const answers of [running, restart]) expect(answers).toMatchObject({ alpha: 'stored@alpha', beta: 'stored@beta' });
  }, LIMIT);

  it('CONTROL one app ships the name: its doc answers its own, and [#43916] its form does the same', async () => {
    const doc = await runThenRestart(env, { type: 'doc', ships: [ALPHA] }, [ALPHA, BETA]);
    const expected = { alpha: 'alpha own@alpha', beta: '409 RESOURCE_CONFLICT', gamma: '409 RESOURCE_CONFLICT', none: 'alpha own@alpha' };
    expect({ running: doc.running, restart: doc.restart }).toEqual({ running: expected, restart: expected });
    const form = await runThenRestart(env, { type: 'form', ships: [ALPHA] }, [ALPHA, BETA]);
    expect({ running: form.running, restart: form.restart }).toEqual({ running: expected, restart: expected });
  }, LIMIT);

  it.each(ORDERS)('form, both apps installed on the running server, $order: each address answers that app\'s own form, and [#43916] no other address answers the stored one', async ({ installs }) => {
    const { running, restart } = await runThenRestart(env, { type: 'form' }, installs);
    const first = short(installs[0]);
    const expected = { alpha: 'alpha own@alpha', beta: 'beta own@beta', gamma: '409 RESOURCE_CONFLICT', none: `${first} own@${first}` };
    expect({ running, restart }).toEqual({ running: expected, restart: expected });
  }, LIMIT);
});

it('[#43611] CONTROL an object read naming its app answers the definition the registry resolves, never the plain copy a stored row left', async () => {
  const engine = new ObjectQL();
  const fields = { name: { type: 'text', label: 'Name' } };
  engine.registry.registerObject({ name: 'alpha_thing', label: 'resolved', fields } as never, ALPHA, 'alpha');
  engine.registry.registerItem('object', { name: 'alpha_thing', label: 'plain copy', fields, _packageId: ALPHA } as never, 'name' as never);
  const find = async () => [];
  const protocol = new ObjectStackProtocolImplementation(Object.assign(Object.create(engine), { find, findOne: async () => null }) as never);
  const served = await protocol.getMetaItem({ type: 'object', name: 'alpha_thing', packageId: ALPHA } as never) as { item?: { label?: unknown } };
  expect(served.item?.label).toBe('resolved');
});
