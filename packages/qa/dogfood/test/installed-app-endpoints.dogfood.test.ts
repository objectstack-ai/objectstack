// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// An endpoint a package declares (`apis:`) is served exactly while the package
// is installed and enabled, without a restart, and `GET /meta/api` and
// `GET /openapi.json` announce it for exactly that time.
//
// Real doors only: a server booted from a multi-package artifact, apps
// installed on it through `POST /marketplace/install-local`, a module switched
// off and on through `PATCH /packages/:id`, a restart over the same install
// ledger, an uninstall through the install door's DELETE. The unit half (store
// reads, rebuilds, what the log says once) is
// `packages/metadata/src/package-endpoints.test.ts`.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';

const INSTALL = '/marketplace/install-local';
/** Every case here boots, installs and restarts servers, and the hook stops them: minutes on a loaded machine, not vitest's seconds. */
const SLOW = 300_000;
const ARMED = { enabled: true, windowMs: 60_000, maxRequests: 1000 };

const object = (name: string) => ({
  name, label: name, pluralLabel: name, sharingModel: 'public_read_write',
  fields: { name: { type: 'text', label: 'Name' } },
});
const find = (name: string, path: string, on: string, more: Record<string, unknown> = {}) => ({
  name, path: `/api/v1/apps/${path}`, method: 'GET', summary: name,
  type: 'object_operation', objectParams: { object: on, operation: 'find' }, ...more,
});
const OPEN = { authRequired: false, rateLimit: ARMED };

const HOST = { id: 'com.qa.host', name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };
/** A module the server boots with. `beta_host` reads another package's object, so nothing but the endpoint is beta's. */
const BETA = {
  id: 'com.qa.beta', name: 'beta', namespace: 'beta', version: '1.0.0', type: 'module',
  dependencies: { [HOST.id]: '*' },
  objects: [object('beta_item')],
  apis: [
    find('beta_items', 'beta/items', 'beta_item'),
    find('beta_host', 'beta/hostitems', 'host_item'),
    find('beta_open', 'beta/open', 'beta_item', OPEN),
  ],
};
const gamma = (version: string, apis: unknown[]) => ({
  id: 'com.qa.gamma', name: 'gamma', namespace: 'gamma', version, type: 'app', objects: [object('gamma_item')], apis,
  flows: [{
    name: 'gamma_flow', label: 'Gamma flow', type: 'autolaunched', runAs: 'user', status: 'active',
    nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'end', type: 'end', label: 'End' }],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
  }],
});
const GAMMA_1 = gamma('1.0.0', [
  find('gamma_items', 'gamma/items', 'gamma_item'),
  find('gamma_old', 'gamma/old', 'gamma_item'),
  find('gamma_open', 'gamma/open', 'gamma_item', OPEN),
  { name: 'gamma_run', path: '/api/v1/apps/gamma/run', method: 'POST', type: 'flow', target: 'gamma_flow' },
]);
/** Drops `gamma_old`, moves `gamma_items`, adds `gamma_new` and a second one that needs no sign-in. */
const GAMMA_2 = gamma('1.1.0', [
  find('gamma_items', 'gamma/moved', 'gamma_item'),
  find('gamma_new', 'gamma/new', 'gamma_item'),
  find('gamma_open', 'gamma/open', 'gamma_item', OPEN),
  find('gamma_status', 'gamma/status', 'gamma_item', OPEN),
]);
/** Shares beta's namespace as its declared dependent (ADR-0141 D5), under names that sort first. `aaa_open` loses its route to beta, `beta_unmetered` fails a check. */
const ADDON = {
  id: 'com.qa.addon', name: 'addon', namespace: 'beta', version: '1.0.0', type: 'app',
  dependencies: { [BETA.id]: '*' },
  objects: [object('beta_extra')],
  apis: [find('aaa_beta', 'beta/items', 'beta_extra'), find('beta_extras', 'beta/extras', 'beta_extra'),
    find('aaa_open', 'beta/open', 'beta_extra', OPEN), find('beta_unmetered', 'beta/unmetered', 'beta_extra', { authRequired: false })],
};

let root: string;
let previousHome: string | undefined;
const booted: VerifyStack[] = [];

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'installed-app-endpoints-'));
  previousHome = process.env.OS_HOME;
  process.env.OS_HOME = join(root, 'home');
}, SLOW);
afterAll(async () => {
  for (const server of booted) await server.stop().catch(() => undefined);
  if (previousHome === undefined) delete process.env.OS_HOME;
  else process.env.OS_HOME = previousHome;
  rmSync(root, { recursive: true, force: true });
}, SLOW);

interface Session { server: VerifyStack; admin: string; member: string }

async function boot(dir: string, member: string): Promise<Session> {
  const host = { ...HOST, objects: [object('host_item')] };
  writeFileSync(join(dir, 'objectstack.json'), JSON.stringify({
    manifest: HOST, objects: [], views: [], apps: [], flows: [], requires: [],
    packages: [{ manifest: host }, { manifest: BETA }],
  }));
  const server = await bootStack({ manifest: HOST } as never, {
    hostRoot: dir, artifact: 'objectstack.json', automation: true,
    extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(dir, 'installed') })],
  } as never);
  booted.push(server);
  return { server, admin: await server.signIn(), member: await server.signUp(member, 'Passw0rd!x9', 'Member') };
}

const answer = async (response: Response) => {
  const body = await response.json().catch(() => undefined) as { error?: { code?: string } } | undefined;
  return body?.error?.code ? `${response.status} ${body.error.code}` : String(response.status);
};
const asAdmin = async ({ server, admin }: Session, path: string) => answer(await server.apiAs(admin, 'GET', `/apps/${path}`));
const anonymous = async ({ server }: Session, path: string) => answer(await server.api(`/apps/${path}`));

/** What an endpoint answers the three callers, and which of `names`' endpoints each face announces. */
const callers = async (session: Session, path: string) => [
  await asAdmin(session, path),
  await answer(await session.server.apiAs(session.member, 'GET', `/apps/${path}`)),
  await anonymous(session, path),
];
async function announced({ server, admin }: Session, namespace: string) {
  const listed = await (await server.apiAs(admin, 'GET', '/meta/api')).json() as { data?: unknown; items?: unknown[] };
  const items = ((listed.data as { items?: unknown[] })?.items ?? listed.data ?? listed.items ?? []) as Array<{ name: string; path: string }>;
  const document = await (await server.apiAs(admin, 'GET', '/openapi.json')).json() as { paths: Record<string, { get?: { operationId?: string }; post?: { operationId?: string } }> };
  const mount = `/apps/${namespace}/`;
  return {
    meta: items.filter((item) => item.path.includes(mount)).map((item) => item.name).sort(),
    openapi: Object.entries(document.paths).filter(([path]) => path.includes(mount)).map(([, at]) => (at.get ?? at.post)?.operationId).sort(),
  };
}
const both = (...names: string[]) => ({ meta: names, openapi: names });

/** Install `manifest`; what the answer lists as open to callers without a sign-in (`undefined`: no list). */
async function install({ server, admin }: Session, manifest: unknown): Promise<unknown> {
  const response = await server.apiAs(admin, 'POST', INSTALL, { manifest });
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json() as { data: { openAddresses?: unknown } }).data.openAddresses;
}
const opens = (name: string, path: string) =>
  ({ kind: 'endpoint', method: 'GET', path: `/api/v1/apps/${path}`, name, packageId: 'com.qa.gamma' });
/** What the installed-apps listing says an app opens now to callers without a sign-in. */
async function listed({ server, admin }: Session, manifestId: string): Promise<unknown> {
  const { data } = await (await server.apiAs(admin, 'GET', INSTALL)).json() as { data: { items: Array<{ manifestId: string; openAddresses?: unknown }> } };
  return data.items.find((item) => item.manifestId === manifestId)?.openAddresses;
}
async function toggle({ server, admin }: Session, verb: 'enable' | 'disable'): Promise<void> {
  expect((await server.apiAs(admin, 'PATCH', `/packages/${BETA.id}/${verb}`)).status).toBe(200);
}

const NOT_FOUND = '404 ENDPOINT_NOT_FOUND';
const NOWHERE = [NOT_FOUND, NOT_FOUND, NOT_FOUND];
const SERVED = ['200', '403 PERMISSION_DENIED', '401 UNAUTHENTICATED'];
/** One that needs no sign-in: the guest reaches it, and is judged by what a guest may read, like the member. */
const SERVED_OPEN = ['200', '403 PERMISSION_DENIED', '403 PERMISSION_DENIED'];

describe('endpoints of an app installed on a running server', () => {
  it('install, restart, upgrade, reinstall and uninstall: served and announced for exactly that time', async () => {
    const dir = mkdtempSync(join(root, 'installed-'));
    let session = await boot(dir, 'm1@example.com');
    expect(await callers(session, 'gamma/items')).toEqual(NOWHERE);
    expect(await announced(session, 'gamma')).toEqual(both());

    // The answer lists the one that needs no sign-in, and so does the installed app.
    const open = [opens('gamma_open', 'gamma/open')];
    expect(await install(session, GAMMA_1)).toEqual(open);
    expect(await listed(session, 'com.qa.gamma')).toEqual(open);
    expect(await callers(session, 'gamma/items')).toEqual(SERVED);
    // One that starts the app's own flow, too.
    expect(await answer(await session.server.apiAs(session.admin, 'POST', '/apps/gamma/run', {}))).toBe('200');
    expect(await callers(session, 'gamma/open')).toEqual(SERVED_OPEN);
    expect(await announced(session, 'gamma')).toEqual(both('gamma_items', 'gamma_old', 'gamma_open', 'gamma_run'));

    await session.server.stop();
    session = await boot(dir, 'm2@example.com');
    expect(await callers(session, 'gamma/items')).toEqual(SERVED);
    expect(await callers(session, 'gamma/open')).toEqual(SERVED_OPEN);
    expect(await listed(session, 'com.qa.gamma')).toEqual(open);
    expect(await announced(session, 'gamma')).toEqual(both('gamma_items', 'gamma_old', 'gamma_open', 'gamma_run'));

    // The upgrade adds one, and only the answer that adds it marks it.
    const added = opens('gamma_status', 'gamma/status');
    for (const [step, answered] of [['the upgrade', { ...added, new: true }], ['the same version again', added]] as const) {
      expect(await install(session, GAMMA_2), step).toEqual([...open, answered]);
      expect(await listed(session, 'com.qa.gamma'), step).toEqual([...open, added]);
      expect(await callers(session, 'gamma/status'), step).toEqual(SERVED_OPEN);
      expect(await callers(session, 'gamma/moved'), step).toEqual(SERVED);
      expect(await callers(session, 'gamma/new'), step).toEqual(SERVED);
      expect(await asAdmin(session, 'gamma/items'), step).toBe(NOT_FOUND);
      expect(await asAdmin(session, 'gamma/old'), step).toBe(NOT_FOUND);
      expect(await announced(session, 'gamma'), step).toEqual(both('gamma_items', 'gamma_new', 'gamma_open', 'gamma_status'));
    }

    const removed = await session.server.apiAs(session.admin, 'DELETE', `${INSTALL}/com.qa.gamma`);
    expect(removed.status, await removed.clone().text()).toBe(200);
    for (const path of ['gamma/moved', 'gamma/open', 'gamma/status']) expect(await callers(session, path)).toEqual(NOWHERE);
    expect(await announced(session, 'gamma')).toEqual(both());
  }, SLOW);
});

describe('endpoints of a module the server boots with', () => {
  it('disable and enable, one that reads another package\'s object included; an installed app never takes its route', async () => {
    const dir = mkdtempSync(join(root, 'booted-'));
    let session = await boot(dir, 'm3@example.com');
    const names = ['beta_host', 'beta_items', 'beta_open'];
    const whenServed = async () => {
      expect(await callers(session, 'beta/items')).toEqual(SERVED);
      expect(await asAdmin(session, 'beta/hostitems')).toBe('200');
      // Its no-sign-in endpoint is matched as before: the guest is judged, not turned away as unknown.
      expect(await anonymous(session, 'beta/open')).toBe('403 PERMISSION_DENIED');
      expect(await asAdmin(session, 'beta/open')).toBe('200');
    };
    await whenServed();
    expect(await announced(session, 'beta')).toEqual(both(...names));

    await toggle(session, 'disable');
    for (const path of ['beta/items', 'beta/hostitems', 'beta/open']) expect(await callers(session, path)).toEqual(NOWHERE);
    expect(await announced(session, 'beta')).toEqual(both());

    await toggle(session, 'enable');
    await whenServed();
    expect(await announced(session, 'beta')).toEqual(both(...names));

    // The contested route: `aaa_beta` sorts before `beta_items`, and the answer still comes from beta's object.
    expect((await session.server.apiAs(session.admin, 'POST', '/data/beta_item', { name: 'from beta' })).status).toBe(201);
    // Neither of its two that need no sign-in is served, so the install lists none.
    expect(await install(session, ADDON)).toBeUndefined();
    expect(await listed(session, ADDON.id)).toBeUndefined();
    const contested = async () => {
      expect(await (await session.server.apiAs(session.admin, 'GET', '/apps/beta/items')).text()).toContain('from beta');
      expect(await asAdmin(session, 'beta/extras')).toBe('200');
      expect(await asAdmin(session, 'beta/unmetered')).toBe(NOT_FOUND);
      expect(await announced(session, 'beta')).toEqual(both('beta_extras', ...names));
    };
    await contested();

    // Switched off, beta gives its routes up: the app's own endpoint takes the open one, and the app is listed with it.
    await toggle(session, 'disable');
    expect(await anonymous(session, 'beta/open')).toBe('403 PERMISSION_DENIED');
    expect(await listed(session, ADDON.id)).toEqual([
      { kind: 'endpoint', method: 'GET', path: '/api/v1/apps/beta/open', name: 'aaa_open', packageId: ADDON.id },
    ]);
    await toggle(session, 'enable');
    expect(await listed(session, ADDON.id)).toBeUndefined();
    await contested();

    await session.server.stop();
    session = await boot(dir, 'm4@example.com');
    expect((await session.server.apiAs(session.admin, 'POST', '/data/beta_item', { name: 'from beta' })).status).toBe(201);
    await contested();
  }, SLOW);

  it('a boot from a configuration that carries `packages[]` serves its modules\' endpoints too', async () => {
    const dir = mkdtempSync(join(root, 'config-'));
    const server = await bootStack({
      manifest: HOST, packages: [{ manifest: { ...HOST, objects: [object('host_item')] } }, { manifest: BETA }],
    } as never, { hostRoot: dir, automation: true } as never);
    booted.push(server);
    const session = { server, admin: await server.signIn(), member: await server.signUp('m5@example.com', 'Passw0rd!x9', 'Member') };
    expect(await callers(session, 'beta/items')).toEqual(SERVED);
    expect(await anonymous(session, 'beta/open')).toBe('403 PERMISSION_DENIED');
    expect(await announced(session, 'beta')).toEqual(both('beta_host', 'beta_items', 'beta_open'));
  }, SLOW);
});
