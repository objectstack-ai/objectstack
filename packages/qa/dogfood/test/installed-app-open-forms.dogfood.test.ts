// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The public forms an installed app opens: what its install answer, the
// installed-apps listing and the anonymous form door say of them agree, and an
// inbound webhook, which takes no unsigned call, is in none of them.
//
// Real doors only, as in `installed-app-endpoints.dogfood.test.ts`, which holds
// the same for the endpoints. The unit half (each refusal of the form doors, a
// read that fails) is
// `packages/cloud-connection/src/marketplace-install-local-open-addresses.test.ts`.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { declaredOverride, ensurePair, inPair, pairOf } from './customization-pair.js';

const INSTALL = '/marketplace/install-local';
/** Every case here boots, installs and restarts servers, and the hook stops them: minutes on a loaded machine, not vitest's seconds. */
const SLOW = 300_000;
const DESK = 'com.qa.desk';
const HOST = { id: 'com.qa.host', name: 'host', namespace: 'host', version: '1.0.0', type: 'app' };
/** A module the server boots with, whose form holds the address `shared` while the module is enabled. */
const BETA_ID = 'com.qa.beta';

const object = (name: string, more: Record<string, unknown> = {}) => ({
  name, label: name, pluralLabel: name, sharingModel: 'public_read_write',
  fields: { name: { type: 'text', label: 'Name' } }, ...more,
});
/** A form of `on`, open to anyone at `/forms/<slug>` unless `sharing` says otherwise. */
const form = (on: string, key: string, slug: string, sharing: Record<string, unknown> = {}) => ({
  name: `${on}.${key}`, object: on, type: 'simple', label: key,
  sections: [{ name: 'main', label: 'Main', fields: [{ field: 'name' }] }],
  sharing: { enabled: true, allowAnonymous: true, publicLink: `/forms/${slug}`, ...sharing },
});
const WEBHOOK_SECRET = 'pin-dogfood-open-forms-hook';
/** An app with an object, the inbound webhook `<ns>_hook`, and `forms`. */
const app = (ns: string, version: string, forms: unknown[], more: Record<string, unknown> = {}) => ({
  id: `com.qa.${ns}`, name: ns, namespace: ns, version, type: 'app', objects: [object(`${ns}_ticket`)], forms,
  flows: [{
    name: `${ns}_hook`, label: `${ns} hook`, type: 'api', runAs: 'system', status: 'active',
    nodes: [
      { id: 'start', type: 'start', label: 'Start', config: { hookId: 'h1', secret: WEBHOOK_SECRET } },
      { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
  }],
  ...more,
});
const CONTACT = form('desk_ticket', 'contact', 'desk-contact');
const CLOSED = form('desk_ticket', 'closed', 'desk-closed', { enabled: false });
const FEEDBACK = form('desk_ticket', 'feedback', 'desk-feedback');

let root: string;
let previousHome: string | undefined;
const booted: VerifyStack[] = [];

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'installed-app-open-forms-'));
  previousHome = process.env.OS_HOME;
  process.env.OS_HOME = join(root, 'home');
}, SLOW);
afterAll(async () => {
  for (const server of booted) await server.stop().catch(() => undefined);
  if (previousHome === undefined) delete process.env.OS_HOME;
  else process.env.OS_HOME = previousHome;
  rmSync(root, { recursive: true, force: true });
}, SLOW);

interface Session { server: VerifyStack; admin: string }

async function boot(dir: string, options: Record<string, unknown> = {}): Promise<Session> {
  const server = await bootStack({
    manifest: HOST, requires: ['automation', 'triggers', 'queue'],
    packages: [
      { manifest: { ...HOST, objects: [object('host_item')] } },
      { manifest: {
        id: BETA_ID, name: 'beta', namespace: 'beta', version: '1.0.0', type: 'module', dependencies: { [HOST.id]: '*' },
        objects: [object('beta_item')], forms: [form('beta_item', 'intake', 'shared')],
      } },
    ],
  } as never, {
    hostRoot: dir, automation: true, ...options,
    extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(dir, 'installed') })],
  } as never);
  booted.push(server);
  return { server, admin: await server.signIn() };
}

/** Install `manifest`; what the answer lists (`undefined`: no list). */
async function install({ server, admin }: Session, manifest: unknown): Promise<unknown> {
  const response = await server.apiAs(admin, 'POST', INSTALL, { manifest });
  expect(response.status, await response.clone().text()).toBe(200);
  return (await response.json() as { data: { openAddresses?: unknown } }).data.openAddresses;
}
/** What the installed-apps listing says an app opens now. */
async function listed({ server, admin }: Session, manifestId = DESK): Promise<unknown> {
  const { data } = await (await server.apiAs(admin, 'GET', INSTALL)).json() as { data: { items: Array<{ manifestId: string; openAddresses?: unknown }> } };
  return data.items.find((item) => item.manifestId === manifestId)?.openAddresses;
}
/** The object the form served to an anonymous visitor at `slug` submits into, or the refusal. */
async function visit({ server }: Session, slug: string): Promise<string> {
  const response = await server.api(`/forms/${slug}`);
  const body = await response.json() as { object?: string; code?: string };
  return `${response.status} ${body.object ?? body.code}`;
}
const NOWHERE = '404 FORM_NOT_FOUND';
const opens = (key: string, slug: string, ns = 'desk') =>
  ({ kind: 'form', method: 'GET', path: `/_console/f/${slug}`, name: `${ns}_ticket.${key}`, packageId: `com.qa.${ns}` });

/** What a post to the app's inbound webhook is answered: unsigned, and signed with the app's secret. */
async function webhook({ server }: Session, flow: string): Promise<number[]> {
  const body = '{"probe":true}';
  const t = Math.floor(Date.now() / 1000);
  const signature = `t=${t},v1=${createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${body}`, 'utf8').digest('hex')}`;
  const answers: number[] = [];
  for (const signed of [{}, { 'x-objectstack-signature': signature }]) {
    const headers = { 'content-type': 'application/json', ...signed } as Record<string, string>;
    answers.push((await server.api(`/automation/hooks/${flow}/h1`, { method: 'POST', headers, body })).status);
  }
  return answers;
}

describe('public forms of an app installed on a running server', () => {
  it('install, restart, upgrade, a form switched off in Setup, and uninstall: listed exactly while a visitor is served', async () => {
    const dir = mkdtempSync(join(root, 'installed-'));
    let session = await boot(dir);
    expect(await visit(session, 'desk-contact')).toBe(NOWHERE);

    const contact = opens('contact', 'desk-contact');
    expect(await install(session, app('desk', '1.0.0', [CONTACT, CLOSED]))).toEqual([contact]);
    expect(await listed(session)).toEqual([contact]);
    expect(await visit(session, 'desk-contact')).toBe('200 desk_ticket');
    expect(await visit(session, 'desk-closed')).toBe(NOWHERE);
    // The webhook is served, and only to a sender that signs with the app's secret: it is not on the list.
    expect(await webhook(session, 'desk_hook')).toEqual([401, 202]);
    // An app whose one form is switched off opens nothing: no list.
    expect(await install(session, app('quiet', '1.0.0', [form('quiet_ticket', 'off', 'quiet', { allowAnonymous: false })]))).toBeUndefined();
    expect(await listed(session, 'com.qa.quiet')).toBeUndefined();

    await session.server.stop();
    session = await boot(dir);
    expect(await listed(session)).toEqual([contact]);
    expect(await visit(session, 'desk-contact')).toBe('200 desk_ticket');

    // The upgrade opens a second form, and only the answer that opens it marks it.
    const second = opens('feedback', 'desk-feedback');
    const upgraded = app('desk', '1.1.0', [CONTACT, CLOSED, FEEDBACK]);
    expect(await install(session, upgraded)).toEqual([contact, { ...second, new: true }]);
    expect(await install(session, upgraded)).toEqual([contact, second]);
    expect(await listed(session)).toEqual([contact, second]);
    expect(await visit(session, 'desk-feedback')).toBe('200 desk_ticket');

    // Switched off by the administrator, in the app's customization package.
    await ensurePair(session.server, session.admin, DESK);
    const off = { ...FEEDBACK, sharing: { ...FEEDBACK.sharing, enabled: false } };
    const saved = await session.server.apiAs(session.admin, 'PUT', inPair(`/meta/form/${FEEDBACK.name}`, DESK), declaredOverride(off, DESK, '1.1.0'));
    expect(saved.status, await saved.clone().text()).toBe(200);
    expect(await visit(session, 'desk-feedback')).toBe(NOWHERE);
    expect(await listed(session)).toEqual([contact]);

    for (const door of [`/packages/${pairOf(DESK)}`, `${INSTALL}/${DESK}`]) {
      const removed = await session.server.apiAs(session.admin, 'DELETE', door);
      expect(removed.status, await removed.clone().text()).toBe(200);
    }
    expect(await visit(session, 'desk-contact')).toBe(NOWHERE);
  }, SLOW);

  it('an address another form holds is listed for the form that is served there', async () => {
    const session = await boot(mkdtempSync(join(root, 'shared-')));
    const toggle = async (verb: 'enable' | 'disable') =>
      expect((await session.server.apiAs(session.admin, 'PATCH', `/packages/${BETA_ID}/${verb}`)).status).toBe(200);
    // The booted module's form keeps the address, so the app opens its other form alone.
    const own = opens('own', 'desk-own');
    const forms = [form('desk_ticket', 'intake', 'shared'), form('desk_ticket', 'own', 'desk-own')];
    expect(await visit(session, 'shared')).toBe('200 beta_item');
    expect(await install(session, app('desk', '1.0.0', forms))).toEqual([own]);
    expect(await visit(session, 'shared')).toBe('200 beta_item');

    await toggle('disable');
    expect(await visit(session, 'shared')).toBe('200 desk_ticket');
    expect(await listed(session)).toEqual([own, opens('intake', 'shared')]);
    await toggle('enable');
    expect(await visit(session, 'shared')).toBe('200 beta_item');
    expect(await listed(session)).toEqual([own]);
  }, SLOW);

  it('a form that cannot take a submission where organizations are kept apart is not listed', async () => {
    const session = await boot(mkdtempSync(join(root, 'walled-')), { multiTenant: 'posture-only' });
    const mixed = app('desk', '1.0.0', [CONTACT, form('desk_lead', 'free', 'desk-free')], {
      objects: [object('desk_ticket'), object('desk_lead', { tenancy: { enabled: false } })],
    });
    const free = { ...opens('free', 'desk-free'), name: 'desk_lead.free' };
    expect(await install(session, mixed)).toEqual([free]);
    expect(await listed(session)).toEqual([free]);
    expect(await visit(session, 'desk-contact')).toBe(NOWHERE);
    expect(await visit(session, 'desk-free')).toBe('200 desk_lead');
  }, SLOW);
});
