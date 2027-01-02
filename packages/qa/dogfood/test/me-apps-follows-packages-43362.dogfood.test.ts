// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#43362, #43337] `GET /me/apps` on a real boot, across the package acts an
// administrator makes on a running server, and with two apps of one name.
//
// The endpoint folded the served apps by name before it judged permissions, so
// of two packages' apps of one name one was lost, and an app the caller may
// not open could push out one they may. It also merged in the metadata
// service, which holds what the booted artifact shipped, so a disabled booted
// package's app stayed listed. Each step below asks it beside
// `GET /meta/app`, the list the console draws, as the administrator and as a
// member: the two answers name the same apps, each with its package.
//
// BETA is a module of the booted artifact, the one kind of booted package the
// disable door admits. GAMMA is installed and uninstalled over HTTP. HOLDER is
// a package an administrator makes on the server, holding apps of the names
// the other two ship.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import type { IMetadataService } from '@objectstack/spec/contracts';

const ROUTE = '/marketplace/install-local';
const HOST = 'com.qa.host';
const BETA = 'com.qa.beta';
const GAMMA = 'com.qa.gamma';
const HOLDER = 'com.example.qaholder';
const host = { id: HOST, name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };

interface ListedApp { name: string; label?: string; _packageId?: string }

// The link is what a member who was granted no object can open: an app that
// leaves a person nothing to open is not offered to them.
const appOf = (ns: string, label: string, extra: Record<string, unknown> = {}) => ({
  name: `${ns}_app`, label,
  navigation: [
    { id: 'nav_visit', type: 'object', label: 'Visits', objectName: `${ns}_visit` },
    { id: 'nav_site', type: 'url', label: 'Site', url: 'https://example.com' },
  ],
  ...extra,
});
const packageOf = (ns: string) => ({
  id: `com.qa.${ns}`, name: ns, namespace: ns, version: '1.0.0', type: 'module', dependencies: { [HOST]: '*' },
  objects: [{ name: `${ns}_visit`, label: 'Visit', nameField: 'title', sharingModel: 'public_read_write', fields: { title: { type: 'text', label: 'Title' } } }],
  apps: [appOf(ns, `${ns} shipped`)],
});

describe('dogfood: GET /me/apps lists the apps GET /meta/app serves, by name and package, as packages come and go', () => {
  let stack: VerifyStack;
  let root: string;
  let savedHome: string | undefined;
  let admin: string;
  let member: string;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'dogfood-me-apps-'));
    // The disable door records its choice under OS_HOME, never this machine's.
    savedHome = process.env.OS_HOME;
    process.env.OS_HOME = join(root, 'home');
    const { id, name, namespace, version, type, dependencies, ...contents } = packageOf('beta');
    writeFileSync(join(root, 'objectstack.json'), JSON.stringify({
      manifest: host, objects: [], views: [], apps: [], flows: [], requires: [],
      packages: [{ manifest: host }, { manifest: { id, name, namespace, version, type, dependencies, ...contents } }],
    }));
    stack = await bootStack({ manifest: host }, {
      hostRoot: root,
      artifact: 'objectstack.json',
      orgContext: true,
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(root, 'installed') })],
    });
    admin = await stack.signIn();
    member = await stack.signUp('me-apps-43362-member@verify.test');
    await land('POST', '/packages', { id: HOLDER, name: 'QA holder', namespace: 'qaholder', version: '1.0.0', type: 'app' });
  }, 180_000);

  afterAll(async () => {
    await stack?.stop();
    if (savedHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = savedHome;
    if (root) rmSync(root, { recursive: true, force: true });
  });

  async function act(token: string, method: string, path: string, body?: unknown) {
    const res = await stack.apiAs(token, method, path, body);
    return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
  }
  async function land(method: string, path: string, body?: unknown) {
    const answer = await act(admin, method, path, body);
    expect(answer.status, `${method} ${path}: ${JSON.stringify(answer.body)}`).toBeLessThan(300);
    return answer.body;
  }
  /** Save HOLDER's own app under a name another package ships. */
  const saveOwn = (ns: string, extra: Record<string, unknown> = {}) =>
    land('PUT', `/meta/app/${ns}_app?package=${HOLDER}`, appOf(ns, `${ns} own`, extra));
  const dropOwn = (ns: string) => land('DELETE', `/meta/app/${ns}_app?package=${HOLDER}`);

  /** The apps of the names this file uses, as `name | package | label`. */
  const spelled = (apps: unknown): string[] =>
    (apps as ListedApp[]).filter((app) => /^(beta|gamma)_app$/.test(app.name)).map((app) => `${app.name} | ${app._packageId} | ${app.label}`).sort();

  /** Both lists answer `apps`, for the administrator and the member alike. */
  async function expectListed(when: string, apps: readonly string[]) {
    for (const [who, token] of [['administrator', admin], ['member', member]] as const) {
      const served = await act(token, 'GET', '/meta/app');
      const mine = await act(token, 'GET', '/me/apps');
      expect([when, who, served.status, mine.status]).toEqual([when, who, 200, 200]);
      expect([when, who, 'GET /meta/app', ...spelled(served.body?.items)]).toEqual([when, who, 'GET /meta/app', ...apps]);
      expect([when, who, 'GET /me/apps', ...spelled(mine.body?.apps)]).toEqual([when, who, 'GET /me/apps', ...apps]);
    }
  }

  const BETA_SHIPPED = `beta_app | ${BETA} | beta shipped`;
  const BETA_OWN = `beta_app | ${HOLDER} | beta own`;
  const GAMMA_SHIPPED = `gamma_app | ${GAMMA} | gamma shipped`;
  const GAMMA_OWN = `gamma_app | ${HOLDER} | gamma own`;

  it('an installed package\'s app: listed after the install, gone on the disable, back on the enable, gone after the uninstall', async () => {
    await expectListed('before the install', [BETA_SHIPPED]);
    await land('POST', ROUTE, { manifest: packageOf('gamma') });
    await expectListed('installed', [BETA_SHIPPED, GAMMA_SHIPPED]);
    await land('PATCH', `/packages/${GAMMA}/disable`);
    await expectListed('disabled', [BETA_SHIPPED]);
    await land('PATCH', `/packages/${GAMMA}/enable`);
    await expectListed('enabled', [BETA_SHIPPED, GAMMA_SHIPPED]);
    await land('DELETE', `${ROUTE}/${GAMMA}`);
    await expectListed('uninstalled', [BETA_SHIPPED]);
  }, 60_000);

  it('a booted module\'s app: gone on the disable, though the metadata service still holds it, and back on the enable', async () => {
    await land('PATCH', `/packages/${BETA}/disable`);
    const held = await stack.kernel.getService<IMetadataService>('metadata').list('app');
    expect(spelled(held)).toEqual([BETA_SHIPPED]);
    await expectListed('disabled', []);
    await land('PATCH', `/packages/${BETA}/enable`);
    await expectListed('enabled', [BETA_SHIPPED]);
  }, 60_000);

  it('two packages hold an app of one name: both are listed, and each comes and goes with its own package', async () => {
    await saveOwn('beta');
    await expectListed('both open to everyone', [BETA_OWN, BETA_SHIPPED]);
    await land('PATCH', `/packages/${BETA}/disable`);
    await expectListed('the shipping package disabled', [BETA_OWN]);
    await land('PATCH', `/packages/${BETA}/enable`);
    await expectListed('and enabled', [BETA_OWN, BETA_SHIPPED]);
    await dropOwn('beta');
    await expectListed('the own app deleted', [BETA_SHIPPED]);
  }, 60_000);

  it('one of the two needs a permission: a caller who does not hold it keeps the other, and one who holds it gets both', async () => {
    await saveOwn('beta', { requiredPermissions: ['qa.held_by_nobody'] });
    await expectListed('held by nobody', [BETA_SHIPPED]);
    // `setup.access`: the administrator holds it, the member does not.
    await saveOwn('beta', { requiredPermissions: ['setup.access'] });
    const mine = async (token: string) => spelled((await act(token, 'GET', '/me/apps')).body?.apps);
    expect(await mine(admin)).toEqual([BETA_OWN, BETA_SHIPPED]);
    expect(await mine(member)).toEqual([BETA_SHIPPED]);
    await dropOwn('beta');
  }, 60_000);

  it('a customized app is listed once, in its base\'s place, beside another package\'s app of the name', async () => {
    await land('POST', ROUTE, { manifest: packageOf('gamma') });
    await saveOwn('gamma');
    const ensured = await land('POST', `/packages/${GAMMA}/ensure-customization`);
    const pair = (ensured?.data as { packageId: string }).packageId;
    await land('PUT', `/meta/app/gamma_app?package=${pair}`, { ...appOf('gamma', 'gamma customized'), overrides: { package: GAMMA, basedOn: '1.0.0' } });
    await expectListed('customized', [GAMMA_OWN, `gamma_app | ${GAMMA} | gamma customized`].concat(BETA_SHIPPED).sort());
    await land('DELETE', `/meta/app/gamma_app?package=${pair}`);
    await expectListed('the original restored', [BETA_SHIPPED, GAMMA_OWN, GAMMA_SHIPPED]);
    await dropOwn('gamma');
    await land('DELETE', `${ROUTE}/${GAMMA}`);
  }, 60_000);
});
