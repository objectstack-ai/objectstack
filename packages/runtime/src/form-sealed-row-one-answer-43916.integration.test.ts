// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43916, ADR-0131 D6, ADR-0159 D6] A stored `form` bound to no package,
 * beside an installed app's own form of the name.
 *
 * READS: the app's own form is the one in force. The read naming the app, the
 * read naming no app, the layered read, the execution read and the list all
 * answer it, wherever the app comes from (the booted artifact, or an install
 * on the running server), before and after a restart, and whether the row was
 * stored before the app or after it. When no installed app ships the form any
 * more, the stored row is the environment's own form again.
 *
 * PUBLIC DOORS: a stored body of the name that withdraws a form closes its
 * public address, at the door that serves the form and at the door that takes
 * the submission. A form under another name is a different form.
 *
 * The rig is the kernel `createStandaloneStack` composes for a compiled
 * artifact, over a SQLite file, with the dispatcher's own metadata route and
 * the two form routes of `@objectstack/rest`. An install registers through the
 * `manifest` service, as the install door does, and again on `kernel:ready` at
 * each later boot, as its rehydrate does.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel, type PluginContext } from '@objectstack/core';
import { MetadataPlugin } from '@objectstack/metadata';
import type { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL, ObjectQLPlugin } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RestServer } from '@objectstack/rest';
import { resolveThrownHttpError } from '@objectstack/types';
import { HttpDispatcher } from './http-dispatcher.js';
import { AppPlugin } from './app-plugin.js';
import { loadArtifactBundle } from './load-artifact-bundle.js';

const CALLER = { userId: 'u_admin', tenantId: 'org_qa', isSystem: false, positions: [], permissions: [], systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] };
const HOST = 'com.qa.host';
/** The customization package of the App every member below belongs to. */
const PAIR = `${HOST}.custom`;
const ALPHA = 'com.qa.alpha';
const BETA = 'com.qa.beta';
/** Installed, and ships no form of the name. */
const GAMMA = 'com.qa.gamma';
const LIMIT = 60_000;
const OBJECT = 'qa_shared';
/** An object whose rows belong to an organization: no anonymous submission into it on a walled posture. */
const WALLED = 'qa_walled';
const NAME = `${OBJECT}.simple`;
const SLUG = 'qa-form';
const MOVED = 'qa-form-moved';
const CLOSED = '404 FORM_NOT_FOUND';

type Body = Record<string, unknown>;
type Response = { status?: number; body?: Body };

const open = (slug = SLUG) => ({ enabled: true, allowAnonymous: true, publicLink: `/forms/${slug}` });
const off = () => ({ ...open(), enabled: false });
const until = (expiresAt: string) => ({ ...open(), expiresAt });
const form = (label: string, sharing?: Body, name = NAME): Body =>
  ({ name, label, title: label, object: OBJECT, type: 'simple', sections: [{ fields: ['name'] }], ...(sharing ? { sharing } : {}) });
const short = (id: string) => id.split('.').pop()!;

/** What each app ships, by package id. */
type Ships = Readonly<Record<string, readonly Body[]>>;
const own = (id: string) => form(`${short(id)} own`, open());
const manifestOf = (id: string, ships: Ships) => ({
  id, name: short(id), namespace: short(id), version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
  ...(ships[id] ? { forms: ships[id] } : {}),
});

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const undo of cleanup.splice(0).reverse()) await undo(); });

interface Apps { ships: Ships; booted?: readonly string[]; /** The posture the deployment's `tenancy` service reports. */ posture?: 'isolated' }

/** One boot over `root`'s database: `booted` in the compiled artifact, `rehydrated` installed at an earlier boot. */
async function boot(root: string, env: string | undefined, { ships, booted = [], posture }: Apps, rehydrated: readonly string[] = []) {
  const engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(root, 'db.sqlite') }, useNullAsDefault: true }) as never, true);
  const artifact = join(root, 'objectstack.json');
  const host = { id: HOST, name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };
  const fields = { name: { name: 'name', type: 'text', label: 'Name' } };
  const objects = [{ name: OBJECT, label: 'Shared', tenancy: { enabled: false }, fields }, { name: WALLED, label: 'Walled', fields }];
  writeFileSync(artifact, JSON.stringify({
    manifest: host, objects, views: [], apps: [], flows: [], requires: [],
    packages: [{ manifest: { ...host, objects } }, ...[GAMMA, ...booted].map((id) => ({ manifest: manifestOf(id, ships) }))],
  }));
  const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
  await kernel.use(new MetadataPlugin({ watch: false, artifactWatch: false, artifactSource: { mode: 'local-file', path: artifact }, rootDir: root } as never));
  await kernel.use(new ObjectQLPlugin({ ql: engine, ...(env === undefined ? {} : { environmentId: env, hydrateMetadataFromDb: true }) }));
  await kernel.use(new AppPlugin(await loadArtifactBundle(artifact, { tag: '[#43916 rig]', unwrapEnvelope: true }), undefined, { skipSeedData: true, securityMetadataRegistrar: 'artifact-door' }));
  const install = async (id: string) => {
    await kernel.getService<{ register(m: unknown, o: { source: string }): Promise<void> | void }>('manifest').register(manifestOf(id, ships), { source: 'marketplace' });
  };
  await kernel.use({
    name: 'qa.43916.rehydrate',
    dependencies: ['com.objectstack.engine.objectql'],
    init: async (ctx: PluginContext) => { ctx.hook('kernel:ready', async () => { for (const id of rehydrated) await install(id); }); },
  });
  if (posture) await kernel.use({ name: 'qa.43916.tenancy', init: async (ctx: PluginContext) => { ctx.registerService('tenancy', { posture }); } });
  await kernel.bootstrap();
  await engine.syncSchemas();
  let up = true;
  const stop = async () => { if (up) { up = false; await kernel.shutdown(); } };
  cleanup.push(stop);

  const dispatcher = new HttpDispatcher(kernel as never, undefined, { enforceProjectMembership: false });
  (dispatcher as unknown as { timedResolveExecutionContext: unknown }).timedResolveExecutionContext = async () => ({ ...CALLER });
  const protocol = kernel.getService<ObjectStackProtocolImplementation>('protocol');
  const noop = () => {};
  const rest = new RestServer({ get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} } as never, protocol as never, { api: { requireAuth: false } } as never,
    ...(Array(17).fill(undefined) as []), (async () => (posture ? { posture } : undefined)) as never);
  rest.registerRoutes();
  const route = (method: string, path: string) => rest.getRoutes().find((r) => r.method === method && r.path === `/api/v1${path}`)!.handler as unknown as (req: unknown, res: unknown) => Promise<void>;
  const door = async (method: 'GET' | 'POST', slug: string): Promise<string> => {
    const seen: Response = {};
    const res: Record<string, unknown> = {};
    Object.assign(res, { header: () => res, setHeader: () => res, send: () => res, end: () => res, status: (n: number) => { seen.status = n; return res; }, json: (b: Body) => { seen.body = b; return res; } });
    const handler = method === 'GET' ? route('GET', '/forms/:slug') : route('POST', '/forms/:slug/submit');
    await handler({ params: { slug }, query: {}, headers: {}, ...(method === 'POST' ? { body: { name: 'x' } } : {}) }, res);
    if (seen.body?.code !== undefined) return `${seen.status} ${String(seen.body.code)}`;
    return method === 'GET' ? `200 ${String((seen.body?.form as Body | undefined)?.title)}` : `${seen.status ?? 200}`;
  };
  /** What the two public doors answer at `slug`. */
  const doors = async (slug = SLUG) => ({ form: await door('GET', slug), submit: await door('POST', slug) });

  const show = (item: unknown): string => {
    const it = item as Body | null | undefined;
    return it === undefined || it === null ? 'none' : `${String(it.label)}@${typeof it._packageId === 'string' ? short(it._packageId) : '-'}`;
  };
  const attempt = async (read: () => Promise<string>): Promise<string> => {
    try {
      return await read();
    } catch (error) {
      const thrown = resolveThrownHttpError(error);
      return `${thrown.status} ${thrown.code}`;
    }
  };
  const http = (path: string, packageId: string | undefined, pick: (data: Body | undefined) => string) => attempt(async () => {
    const out = await dispatcher.dispatch('GET', path, undefined, packageId ? { package: packageId } : {}, { request: new Request(`http://localhost/api/v1${path}`) } as never, '/api/v1') as { response?: { status: number; body?: { data?: Body; error?: { code?: string } } } };
    return out.response?.status === 200 ? pick(out.response.body?.data) : `${out.response?.status} ${out.response?.body?.error?.code}`;
  });
  const read = (packageId?: string) => http(`/meta/form/${NAME}`, packageId, (data) => show(data?.item));
  const named = (items: unknown): string => (items as Body[]).filter((i) => i?.name === NAME).map(show).sort().join(' + ') || 'none';
  /** Every read of the name: naming `packageId` (`at`), then naming no app (`bare`). */
  const reads = async (packageId: string) => {
    const table = async (pkg: string | undefined) => ({
      read: await read(pkg),
      layered: await attempt(async () => show((await protocol.getMetaItemLayered({ type: 'form', name: NAME, ...(pkg ? { packageId: pkg } : {}) } as never) as { effective?: unknown }).effective)),
      execution: await attempt(async () => show((await protocol.getMetaItemForExecution({ type: 'form', name: NAME, ...(pkg ? { packageId: pkg } : {}) } as never) as { item?: unknown }).item)),
      list: await http('/meta/form', pkg, (data) => named(data?.items)),
    });
    return { at: await table(packageId), bare: await table(undefined) };
  };
  const store = (body: Body, packageId: string | null = null) => engine.insert('sys_metadata', {
    type: 'form', name: body.name, namespace: 'default', package_id: packageId, scope: 'platform', strategy: 'merge', state: 'active', version: 1, metadata: JSON.stringify(body),
  }, { context: { isSystem: true } } as never);
  return { kernel, engine, protocol, install, stop, read, reads, doors, store };
}
type Server = Awaited<ReturnType<typeof boot>>;

interface Scenario extends Apps {
  installs?: readonly string[];
  /** The rows the database holds before the app is there. */
  rows?: ReadonlyArray<{ body: Body; packageId?: string }>;
}

/** The rows stored by an earlier boot, then `installs` installed on the running server, then a restart: `look` at each. */
async function runThenRestart<T>(env: string | undefined, scenario: Scenario, look: (server: Server) => Promise<T>) {
  const { rows = [], installs = [] } = scenario;
  const root = mkdtempSync(join(tmpdir(), 'os-43916-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const first = await boot(root, env, scenario);
  for (const { body, packageId } of rows) await first.store(body, packageId ?? null);
  await first.stop();
  const server = await boot(root, env, scenario);
  for (const id of installs) await server.install(id);
  const running = await look(server);
  await server.stop();
  const restarted = await boot(root, env, scenario, installs);
  return { running, restart: await look(restarted), restarted };
}

const KERNELS = [
  { kernel: 'a kernel with no environment', env: undefined },
  { kernel: 'a kernel with an environment', env: 'env_local' },
] as const;
const ONE = { [ALPHA]: [own(ALPHA)] };
const ARRIVALS = [
  { arrival: 'the app in the booted artifact', booted: [ALPHA, BETA], installs: [] },
  { arrival: 'the app installed on the running server', booted: [], installs: [ALPHA, BETA] },
] as const;
const everywhere = (answer: string) => ({ read: answer, layered: answer, execution: answer, list: answer });

describe.each(KERNELS)('[#43916] a stored form bound to no package beside an app\'s own: $kernel', ({ env }) => {
  describe.each(ARRIVALS)('$arrival', ({ booted, installs }) => {
    it('every read answers the app\'s own form, at once and after a restart; a read naming an app that ships none is refused', async () => {
      const { running, restart, restarted } = await runThenRestart(env, { ships: ONE, booted, installs, rows: [{ body: form('stored') }] },
        // The list first: on a kernel with no environment it lays the stored rows into the registry again.
        async (server) => ({ ...(await server.reads(ALPHA)), beta: await server.read(BETA), gamma: await server.read(GAMMA) }));
      const expected = { at: everywhere('alpha own@alpha'), bare: everywhere('alpha own@alpha'), beta: '409 RESOURCE_CONFLICT', gamma: '409 RESOURCE_CONFLICT' };
      expect({ running, restart }).toEqual({ running: expected, restart: expected });

      const { registry } = restarted.engine;
      registry.disablePackage(ALPHA);
      expect({ at: await restarted.read(ALPHA), bare: await restarted.read() }).toEqual({ at: '404 RESOURCE_NOT_FOUND', bare: '404 RESOURCE_NOT_FOUND' });
      registry.enablePackage(ALPHA);
      expect(await restarted.reads(ALPHA)).toEqual({ at: everywhere('alpha own@alpha'), bare: everywhere('alpha own@alpha') });
      // No installed app ships the form any more: the row is the environment's own.
      registry.uninstallPackage(ALPHA);
      expect(await restarted.read()).toBe('stored@-');
    }, LIMIT);

    it('a row stored while the server runs changes none of these answers', async () => {
      const look = async (server: Server) => {
        if ((await server.engine.find('sys_metadata', { where: { type: 'form', name: NAME }, context: { isSystem: true } } as never)).length === 0) await server.store(form('stored'));
        await server.reads(ALPHA);
        return server.reads(ALPHA);
      };
      const { running, restart } = await runThenRestart(env, { ships: ONE, booted, installs }, look);
      const expected = { at: everywhere('alpha own@alpha'), bare: everywhere('alpha own@alpha') };
      expect({ running, restart }).toEqual({ running: expected, restart: expected });
    }, LIMIT);

    it.each([
      { row: 'with its link switched off', rows: [{ body: form('stored', off()) }] },
      { row: 'with no public link', rows: [{ body: form('stored') }] },
      { row: 'whose link names no switch', rows: [{ body: form('stored', { publicLink: `/forms/${SLUG}` }) }] },
      { row: 'whose link names another address', rows: [{ body: form('stored', open(MOVED)) }] },
      { row: 'whose expiry has passed', rows: [{ body: form('stored', until('2020-01-01T00:00:00.000Z')) }] },
      { row: 'whose expiry cannot be read as a date', rows: [{ body: form('stored', until('one day')) }] },
      { row: 'that names no object', rows: [{ body: { ...form('stored', open()), object: undefined } }] },
      { row: 'on an object that takes no anonymous submission on the posture in force', rows: [{ body: { ...form('stored', open()), object: WALLED } }], posture: 'isolated' as const },
      { row: 'with its link switched off, bound to an app that ships no form of the name', rows: [{ body: form('stored', off()), packageId: BETA }] },
    ])('a stored form $row closes the public address of the app\'s form, at both doors', async ({ rows, posture }: { rows: ReadonlyArray<{ body: Body; packageId?: string }>; posture?: 'isolated' }) => {
      const { running, restart } = await runThenRestart(env, { ships: ONE, booted, installs, rows, posture },
        async (server) => ({ at: await server.doors(), moved: await server.doors(MOVED) }));
      const closed = { at: { form: CLOSED, submit: CLOSED }, moved: { form: CLOSED, submit: CLOSED } };
      expect({ running, restart }).toEqual({ running: closed, restart: closed });
    }, LIMIT);

    it('a stored form with its link switched off closes the address while the server runs, with no restart', async () => {
      const { running, restart } = await runThenRestart(env, { ships: ONE, booted, installs }, async (server) => {
        await server.store(form('stored', off()));
        return server.doors();
      });
      const closed = { form: CLOSED, submit: CLOSED };
      expect({ running, restart }).toEqual({ running: closed, restart: closed });
    }, LIMIT);

    it.each([
      { row: 'no stored form', rows: [], title: 'alpha own' },
      { row: 'a stored form that opens the same address', rows: [{ body: form('stored', open()) }], title: 'alpha own' },
      { row: 'a stored form that opens the same address until a later date', rows: [{ body: form('stored', until('2999-01-01T00:00:00.000Z')) }], title: 'alpha own' },
      { row: 'a stored form that opens the same address, on a walled posture', rows: [{ body: form('stored', open()) }], title: 'alpha own', posture: 'isolated' as const },
      { row: 'a stored form with no public link behind the app\'s declared override', rows: [{ body: form('stored') }, { body: { ...form('pair', open()), overrides: { package: ALPHA } }, packageId: PAIR }], title: 'pair' },
    ])('CONTROL $row: the address answers, at both doors', async ({ rows, title, posture }: { rows: ReadonlyArray<{ body: Body; packageId?: string }>; title: string; posture?: 'isolated' }) => {
      const { running, restart } = await runThenRestart(env, { ships: ONE, booted, installs, rows, posture }, (server) => server.doors());
      const answers = { form: `200 ${title}`, submit: '201' };
      expect({ running, restart }).toEqual({ running: answers, restart: answers });
    }, LIMIT);

    it('CONTROL a form under another name at the same address is a different form, and answers', async () => {
      const ships = { ...ONE, [GAMMA]: [form('twin', open(), `${OBJECT}.twin`)] };
      const { running, restart } = await runThenRestart(env, { ships, booted, installs, rows: [{ body: form('stored', off()) }] }, (server) => server.doors());
      const twin = { form: '200 twin', submit: '201' };
      expect({ running, restart }).toEqual({ running: twin, restart: twin });
    }, LIMIT);
  });

  it.each([
    { arrival: 'both installed, alpha first', booted: [], installs: [ALPHA, BETA], bare: 'alpha own@alpha' },
    { arrival: 'both installed, beta first', booted: [], installs: [BETA, ALPHA], bare: 'beta own@beta' },
    { arrival: 'alpha in the booted artifact, beta installed', booted: [ALPHA], installs: [BETA], bare: 'alpha own@alpha' },
  ])('two apps ship the form, $arrival: each address answers its app\'s own, and a stored form with no public link closes both apps\' address', async ({ booted, installs, bare }) => {
    const ships = { [ALPHA]: [own(ALPHA)], [BETA]: [own(BETA)] };
    const { running, restart } = await runThenRestart(env, { ships, booted, installs, rows: [{ body: form('stored') }] }, async (server) => {
      const look = async () => ({ alpha: await server.read(ALPHA), beta: await server.read(BETA), gamma: await server.read(GAMMA), bare: await server.read(), doors: await server.doors() });
      const before = await look();
      await server.reads(ALPHA);
      expect(await look()).toEqual(before);
      return before;
    });
    const expected = { alpha: 'alpha own@alpha', beta: 'beta own@beta', gamma: '409 RESOURCE_CONFLICT', bare, doors: { form: CLOSED, submit: CLOSED } };
    expect({ running, restart }).toEqual({ running: expected, restart: expected });
  }, LIMIT);

  // Each app's address is judged on its own, and a withdrawal closes the name in every package.
  describe.each([
    { arrival: 'both in the booted artifact, alpha first', booted: [ALPHA, BETA], installs: [] },
    { arrival: 'both in the booted artifact, beta first', booted: [BETA, ALPHA], installs: [] },
    { arrival: 'both installed, alpha first', booted: [], installs: [ALPHA, BETA] },
    { arrival: 'alpha in the booted artifact, beta installed', booted: [ALPHA], installs: [BETA] },
  ])('two apps open the form at two addresses, $arrival', ({ booted, installs }) => {
    const ships = { [ALPHA]: [own(ALPHA)], [BETA]: [form('beta own', open(MOVED))] };
    const both = async (server: Server) => ({ alpha: await server.doors(), beta: await server.doors(MOVED) });
    const closed = { alpha: { form: CLOSED, submit: CLOSED }, beta: { form: CLOSED, submit: CLOSED } };
    const override = { body: { ...form('pair', open()), overrides: { package: ALPHA } }, packageId: PAIR };

    it.each([
      { row: 'that opens alpha\'s address', rows: [{ body: form('stored', open()) }] },
      { row: 'that opens beta\'s address', rows: [{ body: form('stored', open(MOVED)) }] },
      { row: 'that opens alpha\'s address, behind alpha\'s declared override and over beta\'s form', rows: [{ body: form('stored', open()) }, override] },
    ])('a stored form $row closes the name at both', async ({ rows }) => {
      const { running, restart } = await runThenRestart(env, { ships, booted, installs, rows }, both);
      expect({ running, restart }).toEqual({ running: closed, restart: closed });
    }, LIMIT);

    it.each([
      { row: 'no stored form', rows: [], alpha: 'alpha own' },
      // Not for beta first in the booted artifact: the list serves alpha's override in beta's slot there, with or without a stored form of no app.
      ...(booted[0] === BETA ? [] : [{ row: 'alpha\'s declared override alone', rows: [override], alpha: 'pair' }]),
    ])('CONTROL $row: both answer', async ({ rows, alpha }) => {
      const { running, restart } = await runThenRestart(env, { ships, booted, installs, rows }, both);
      const answers = { alpha: { form: `200 ${alpha}`, submit: '201' }, beta: { form: '200 beta own', submit: '201' } };
      expect({ running, restart }).toEqual({ running: answers, restart: answers });
    }, LIMIT);
  });

  it('CONTROL a form no app ships is the environment\'s own: every read and both doors answer the stored row', async () => {
    const { running, restart } = await runThenRestart(env, { ships: {}, installs: [ALPHA], rows: [{ body: form('stored', open()) }] },
      async (server) => ({ bare: (await server.reads(ALPHA)).bare, doors: await server.doors() }));
    const expected = { bare: everywhere('stored@-'), doors: { form: '200 stored', submit: '201' } };
    expect({ running, restart }).toEqual({ running: expected, restart: expected });
  }, LIMIT);

  it('the layer scoped to a package, which the package export reads, lists that package\'s own form alone', async () => {
    const { running } = await runThenRestart(env, { ships: ONE, installs: [ALPHA], rows: [{ body: form('stored', off()) }] }, async (server) => {
      const { items } = await server.protocol.getMetaItemsPerPackage({ type: 'form', packageId: ALPHA }) as { items: Body[] };
      return items.filter((item) => item.name === NAME).map((item) => item.label);
    });
    expect(running).toEqual(['alpha own']);
  }, LIMIT);
});

/**
 * [#44485] The app is uninstalled on the running server, beside the stored
 * form bound to no app: the list names the stored form under no app, as the
 * read of it by name does. The service still held the booted app's
 * registration, and the list stamped the stored form with the app's id.
 */
describe.each(KERNELS)('[#44485] the stored form after the app that shipped the name is uninstalled: $kernel', ({ env }) => {
  describe.each(ARRIVALS)('$arrival', ({ booted, installs }) => {
    it('the list names no app on it, as the read by name does', async () => {
      const { running, restart } = await runThenRestart(env, { ships: ONE, booted, installs, rows: [{ body: form('stored') }] }, async (server) => {
        await server.reads(ALPHA);
        server.engine.registry.uninstallPackage(ALPHA);
        const { at, bare } = await server.reads(ALPHA);
        return { bare, at: { read: at.read, list: at.list.includes('@alpha') ? at.list : 'no alpha' } };
      });
      const expected = { bare: everywhere('stored@-'), at: { read: 'stored@-', list: 'no alpha' } };
      expect({ running, restart }).toEqual({ running: expected, restart: expected });
    }, LIMIT);
  });
});

/**
 * [#45730] The app is uninstalled on the running server, with no stored form:
 * the read by name and the list stop serving its own form at once, wherever
 * the app came from, and the metadata service holds no item of the app, of any
 * type. The service kept the booted app's registrations after the registry
 * withdrew the app, so a booted app's form was served until a restart, where an
 * app installed on the running server answered 404.
 */
describe.each(KERNELS)('[#45730] the app\'s own items after it is uninstalled on the running server: $kernel', ({ env }) => {
  describe.each(ARRIVALS)('$arrival', ({ booted, installs }) => {
    it('the read by name and the list serve none of its items, and the metadata service holds none, with no restart', async () => {
      const { running } = await runThenRestart(env, { ships: ONE, booted, installs }, async (server) => {
        type Bindings = { items: Array<{ name: string; packageId: string | null }> };
        const metadata = server.kernel.getService<{ getRegisteredTypes(): Promise<string[]>; listPackageBindings(type: string): Promise<Bindings> }>('metadata');
        const held = async () => {
          const out: string[] = [];
          for (const type of await metadata.getRegisteredTypes()) {
            for (const item of (await metadata.listPackageBindings(type)).items) if (item.packageId === ALPHA) out.push(`${type}/${item.name}`);
          }
          return out.sort();
        };
        const before = { reads: await server.reads(ALPHA), held: await held() };
        server.engine.registry.uninstallPackage(ALPHA);
        const { at, bare } = await server.reads(ALPHA);
        return { before: before.reads.bare.read, heldBefore: before.held.length > 0 === (booted.length > 0), at: { read: at.read, list: at.list }, bare: { read: bare.read, list: bare.list }, held: await held() };
      });
      const gone = { read: '404 RESOURCE_NOT_FOUND', list: 'none' };
      expect(running).toEqual({ before: 'alpha own@alpha', heldBefore: true, at: gone, bare: gone, held: [] });
    }, LIMIT);
  });
});
