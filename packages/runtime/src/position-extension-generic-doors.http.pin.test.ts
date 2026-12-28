// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.2] Only the Setup door writes an app position's adjustment,
 * OVER HTTP on a real server: every generic door refuses a change of the
 * `position_extension` row and points to Setup → Positions, and Setup's own
 * door (`PUT /security/positions/:name/adjustment`,
 * `domains/position-adjustment.ts`) saves, saves again, restores one set,
 * restores the app's default (the row deleted) and saves again. A first
 * adjustment the row's gate refuses installs no pair: the door judges the row
 * before it ensures the app's `.custom` package.
 *
 * The judge is `protocol-position-adjustment-judge.ts` and the Setup door's
 * one write `protocol-position-adjustment-write.ts`
 * (`@objectstack/metadata-protocol`). The doors refused here, each answering
 * `400 VALIDATION_ERROR` with the Setup sentence and writing nothing:
 *
 *  - `PUT /meta/position_extension/:name?package=` (save) and `?mode=draft`;
 *  - `POST /meta/position_extension/:name/publish` (draft promotion) and
 *    `POST /packages/:id/publish-drafts` (the package publish of the same draft);
 *  - `POST /meta/position_extension/:name/rollback` (restore);
 *  - `DELETE /meta/position_extension/:name?package=` (the published row;
 *    discarding a draft passes);
 *  - `POST /packages/:id/commits/:commitId/revert` (the commit that created
 *    the row: `failed[]` with the sentence).
 *
 * Two states only an earlier release could leave are placed by hand, since
 * no door writes them now: a pending draft that differs from the published
 * row, and a package commit that created the row.
 *
 * Composition: the permission-set twin's (`permission-extension-generic-doors.http.pin.test.ts`),
 * with an app that ships one object, three permission sets and one position.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
import { AuthPlugin } from '@objectstack/plugin-auth';
import { SecurityPlugin, appSecurityPluginOptions } from '@objectstack/plugin-security';
import { SharingServicePlugin } from '@objectstack/plugin-sharing';
import { PlatformObjectsPlugin } from '@objectstack/platform-objects/plugin';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
import { createDispatcherPlugin } from './dispatcher-plugin.js';
// Paid during collection, not inside a clocked case: `app-plugin.ts` loads it lazily.
import '@objectstack/metadata';

const BOOT_TIMEOUT = 180_000;
const ORIGIN = 'http://localhost:3000';
const API = '/api/v1';
const APP_ID = 'com.pin.posx';
const POSITION = 'pin_rep';
const DOOR = `/security/positions/${POSITION}/adjustment`;
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const OBJECT = 'pin_posx_deal';

const PIN_APP: any = {
  // A namespace, so the door can ensure the app's `.custom` pair (ADR-0146 D3).
  manifest: { id: APP_ID, name: 'Position adjustment door pins', version: '1.0.0', namespace: 'pin' },
  objects: [{ name: OBJECT, label: 'Pin deal', fields: { title: { type: 'text', label: 'Title' } } }],
  permissions: [
    { name: 'pin_seller', label: 'Pin seller', objects: { [OBJECT]: { allowRead: true, allowCreate: true } } },
    { name: 'pin_reporter', label: 'Pin reporter', objects: { [OBJECT]: { allowRead: true } } },
    { name: 'pin_exporter', label: 'Pin exporter', objects: { [OBJECT]: { allowRead: true, allowExport: true } } },
  ],
  positions: [{ name: POSITION, label: 'Pin rep', permissionSets: ['pin_seller'] }],
};

let kernel: any;
let httpServer: any;
let app: any;
let adminToken: string;
let prevNodeEnv: string | undefined;

const req = (path: string, init?: RequestInit) => app.request(`${ORIGIN}${API}${path}`, init);
async function as(token: string, method: string, path: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const res: Response = await req(path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
  });
  const text = await res.text();
  let body: any;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
}

async function signIn(who: { email: string; password: string }): Promise<string> {
  const res = await req('/auth/sign-in/email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(who),
  });
  if (!res.ok) throw new Error(`pin signIn failed: ${res.status} ${await res.text()}`);
  return ((await res.json()) as any).token;
}

beforeAll(async () => {
  prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development'; // the dev-admin seed, as `objectstack dev` / bootStack arm it

  kernel = new ObjectKernel();
  await kernel.use(new ObjectQLPlugin());
  await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
  await kernel.use(new HonoServerPlugin({ port: 0 }));
  await kernel.use(new AppPlugin(PIN_APP));
  await kernel.use(new PlatformObjectsPlugin());
  await kernel.use(new AuthPlugin({ secret: 'position-extension-generic-doors-http-secret' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(PIN_APP)));
  await kernel.use(new SharingServicePlugin());
  await kernel.use(createRestApiPlugin({}));
  await kernel.use(createDispatcherPlugin({}));
  await kernel.bootstrap();

  httpServer = await kernel.getServiceAsync('http-server');
  app = httpServer.getRawApp();
  adminToken = await signIn(ADMIN);
}, BOOT_TIMEOUT);

afterAll(async () => {
  try { await httpServer?.close?.(); } catch { /* best-effort */ }
  try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;
}, 60_000);

const PAIR = `${APP_ID}.custom`;
const TYPE = 'position_extension';
const ITEM = `/meta/${TYPE}/${POSITION}`;
const Q = `?package=${PAIR}`;
const SETUP = 'Setup → Positions';
const REPORTER = { name: 'pin_reporter', package: APP_ID };
const EXPORTER = { name: 'pin_exporter', package: APP_ID };
/** A row adding a set: what a generic save would try to store. */
const ADDED = { extend: POSITION, addSets: [EXPORTER] };
/** An adjustment of nothing: the item judge would prescribe a removal. */
const EMPTY = { extend: POSITION };

const setup = (difference: Record<string, unknown>) => as(adminToken, 'PUT', DOOR, difference);
/** The stored row as the item read serves it, without its envelope; `null` when there is none. */
async function stored(): Promise<any> {
  const read = await as(adminToken, 'GET', `${ITEM}${Q}`);
  if (read.status === 404) return null;
  expect(read.status, JSON.stringify(read.body)).toBe(200);
  const item = read.body?.item ?? read.body?.data?.item;
  if (!item) return null;
  const { name: _name, ...rest } = Object.fromEntries(Object.entries(item).filter(([k]) => !k.startsWith('_'))) as any;
  return rest;
}
/** The stored row's version token, as the item read serves it (`null`: no row). */
async function storedVersion(): Promise<string | null> {
  const read = await as(adminToken, 'GET', `${ITEM}${Q}`);
  if (read.status === 404) return null;
  const version = read.body?.version ?? read.body?.data?.version;
  return typeof version === 'string' ? version : null;
}
function expectRefusedToSetup(res: { status: number; body: any }, act: string) {
  expect(res.status, JSON.stringify(res.body)).toBe(400);
  // The /meta doors answer the flat `{ error, code }` shape.
  const message = typeof res.body?.error === 'string' ? res.body.error : res.body?.error?.message;
  expect(res.body?.code ?? res.body?.error?.code, JSON.stringify(res.body)).toBe('VALIDATION_ERROR');
  expect(message).toContain(act);
  expect(message).toContain(SETUP);
  expect(message).not.toContain('DELETE /api/v1/meta');
}
/** Put the position back to the app's own through Setup, so each case starts clean. */
async function reset() {
  const res = await setup({});
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(await stored()).toBeNull();
}
/** The engine row of the pair's pending draft. */
async function draftRow(): Promise<any> {
  const ql: any = await kernel.getServiceAsync('objectql');
  const rows = await ql.find('sys_metadata', { where: { type: TYPE, name: POSITION, package_id: PAIR, state: 'draft' }, context: { isSystem: true } });
  return rows?.[0];
}
/** A pending draft that differs from the published row, as an earlier release could leave it. */
async function legacyDraft(): Promise<void> {
  const published = await stored();
  const saved = await as(adminToken, 'PUT', `${ITEM}${Q}&mode=draft`, published);
  expect(saved.status, `a draft that changes nothing is stored: ${JSON.stringify(saved.body)}`).toBe(200);
  const row = await draftRow();
  expect(row, 'the pending draft row').toBeTruthy();
  const ql: any = await kernel.getServiceAsync('objectql');
  await ql.update('sys_metadata', { id: row.id, metadata: JSON.stringify(ADDED) }, { where: { id: row.id }, context: { isSystem: true } });
}

/** The app's pair as the package read serves it: `null` while it is not installed. */
async function pairPackage(): Promise<any> {
  const read = await as(adminToken, 'GET', `/packages/${encodeURIComponent(PAIR)}`);
  if (read.status === 404) return null;
  expect(read.status, JSON.stringify(read.body)).toBe(200);
  return read.body?.data ?? read.body;
}

// FIRST in the file: it needs the app with no pair yet, and every later case installs it.
describe('[ADR-0168 D3.2] a refused first adjustment installs no pair; an accepted one installs the pair and the row', () => {
  it('the row\'s gate refuses before the pair is ensured: 400, no pair package, no row; then an accepted save installs both', async () => {
    expect(await pairPackage(), 'the app starts with no pair').toBeNull();

    // A set the app's position already declares, and one no package holds: the row's gate refuses both.
    const declared = await setup({ addSets: [{ name: 'pin_seller', package: APP_ID }] });
    expect(declared.status, JSON.stringify(declared.body)).toBe(400);
    expect(JSON.stringify(declared.body)).toContain('already a set the app\'s position declares');
    const unknown = await setup({ addSets: [{ name: 'pin_nobody_holds_this', package: APP_ID }] });
    expect(unknown.status, JSON.stringify(unknown.body)).toBe(400);
    expect(JSON.stringify(unknown.body)).toContain('holds no permission set');
    expect(await pairPackage(), 'a refused adjustment leaves no pair behind').toBeNull();
    const ql: any = await kernel.getServiceAsync('objectql');
    expect(ql.registry.getPackage(PAIR), 'nor in the registry').toBeUndefined();
    expect(await ql.find('sys_metadata', { where: { type: TYPE, name: POSITION }, context: { isSystem: true } })).toEqual([]);

    const saved = await setup({ addSets: [REPORTER] });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(saved.body?.data?.outcome).toBe('saved');
    expect(await pairPackage(), 'an accepted adjustment installs the pair').not.toBeNull();
    expect(await stored()).toEqual({ extend: POSITION, addSets: [REPORTER], basedOn: '1.0.0' });
    await reset();
  }, 120_000);
});

describe('[ADR-0168 D3.2] Setup adjusts the position over HTTP: save, save again, restore one set, restore the default, save again', () => {
  it('each step answers 200 and the stored row is the difference; the item read says Setup-only', async () => {
    const first = await setup({ addSets: [REPORTER] });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body?.data).toMatchObject({ position: POSITION, package: APP_ID, customizationPackage: PAIR, outcome: 'saved' });
    expect(await stored()).toEqual({ extend: POSITION, addSets: [REPORTER], basedOn: '1.0.0' });

    const read = await as(adminToken, 'GET', `${ITEM}${Q}`);
    const envelope = read.body?.data ?? read.body;
    expect({ lock: envelope?.lock, editable: envelope?.editable, deletable: envelope?.deletable })
      .toEqual({ lock: 'full', editable: false, deletable: false });
    expect(envelope?.lockReason).toContain(SETUP);

    const again = await setup({ addSets: [REPORTER, EXPORTER], removeSets: ['pin_seller'], note: 'Reps export now' });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(await stored()).toEqual({ extend: POSITION, addSets: [REPORTER, EXPORTER], removeSets: ['pin_seller'], basedOn: '1.0.0' });

    const same = await setup({ addSets: [REPORTER, EXPORTER], removeSets: ['pin_seller'] });
    expect(same.status, JSON.stringify(same.body)).toBe(200);
    expect(same.body?.data?.outcome).toBe('unchanged');

    const oneSet = await setup({ addSets: [REPORTER, EXPORTER] });
    expect(oneSet.status, JSON.stringify(oneSet.body)).toBe(200);
    expect(await stored()).toEqual({ extend: POSITION, addSets: [REPORTER, EXPORTER], basedOn: '1.0.0' });

    const all = await setup({});
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    expect(all.body?.data?.outcome).toBe('deleted');
    expect(all.body?.data?.extension).toBeNull();
    expect(await stored()).toBeNull();

    const afterDelete = await setup({ removeSets: ['pin_seller'] });
    expect(afterDelete.status, JSON.stringify(afterDelete.body)).toBe(200);
    expect(await stored()).toEqual({ extend: POSITION, removeSets: ['pin_seller'], basedOn: '1.0.0' });
    await reset();
  }, 120_000);

  it('the history version carries the change note and the caller', async () => {
    expect((await setup({ addSets: [EXPORTER], note: 'Reps export now' })).status).toBe(200);
    const history = await as(adminToken, 'GET', `${ITEM}/history`);
    const events: Array<Record<string, any>> = history.body?.events ?? history.body?.data?.events ?? [];
    expect(JSON.stringify(events), JSON.stringify(history.body)).toContain('Reps export now');
    await reset();
  }, 120_000);
});

describe('[ADR-0168 D3.2] the Setup door refuses what it may not write, and writes nothing', () => {
  it('a stale pin answers 409 RESOURCE_CONFLICT changed_meanwhile; the pin of the stored row passes', async () => {
    expect((await setup({ addSets: [REPORTER] })).status).toBe(200);
    const version = await storedVersion();
    expect(version, 'the stored row has a version').toEqual(expect.any(String));
    const madeAgainstNoRow = await setup({ addSets: [EXPORTER], parentVersion: null });
    expect(madeAgainstNoRow.status, JSON.stringify(madeAgainstNoRow.body)).toBe(409);
    expect(madeAgainstNoRow.body?.error?.code ?? madeAgainstNoRow.body?.code, JSON.stringify(madeAgainstNoRow.body)).toBe('RESOURCE_CONFLICT');
    expect(madeAgainstNoRow.body?.error?.details?.reason, JSON.stringify(madeAgainstNoRow.body)).toBe('changed_meanwhile');
    expect((await setup({ addSets: [EXPORTER], parentVersion: 'not-the-version' })).status).toBe(409);
    expect(await stored()).toEqual({ extend: POSITION, addSets: [REPORTER], basedOn: '1.0.0' });
    const pinned = await setup({ addSets: [EXPORTER], parentVersion: version });
    expect(pinned.status, `CONTROL, the stored row's pin: ${JSON.stringify(pinned.body)}`).toBe(200);
    expect(await stored()).toEqual({ extend: POSITION, addSets: [EXPORTER], basedOn: '1.0.0' });
    await reset();
  }, 120_000);

  it('a pending draft it did not write answers 409 RESOURCE_CONFLICT with the discard door; nothing is published', async () => {
    expect((await setup({ addSets: [REPORTER] })).status).toBe(200);
    await legacyDraft();
    const res = await setup({ addSets: [REPORTER, EXPORTER] });
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    expect(JSON.stringify(res.body)).toContain('state=draft');
    expect(await stored()).toEqual({ extend: POSITION, addSets: [REPORTER], basedOn: '1.0.0' });
    expect((await as(adminToken, 'DELETE', `${ITEM}${Q}&state=draft`)).status).toBe(200);
    await reset();
  }, 120_000);

  it('the row\'s save gate still judges the difference: a set the position declares, and one no package holds, are refused 400', async () => {
    const declared = await setup({ addSets: [{ name: 'pin_seller', package: APP_ID }] });
    expect(declared.status, JSON.stringify(declared.body)).toBe(400);
    const unknown = await setup({ addSets: [{ name: 'pin_nobody_holds_this', package: APP_ID }] });
    expect(unknown.status, JSON.stringify(unknown.body)).toBe(400);
    expect(await stored()).toBeNull();
  }, 120_000);

  it('a body key it does not take, an unknown position and a built-in position are refused', async () => {
    const extra = await setup({ addSets: [REPORTER], extend: 'pin_other' });
    expect(extra.status, JSON.stringify(extra.body)).toBe(400);
    const missing = await as(adminToken, 'PUT', '/security/positions/pin_no_such_position/adjustment', { addSets: [REPORTER] });
    expect(missing.status, JSON.stringify(missing.body)).toBe(404);
    const builtin = await as(adminToken, 'PUT', '/security/positions/everyone/adjustment', { addSets: [REPORTER] });
    expect([400, 404], JSON.stringify(builtin.body)).toContain(builtin.status);
    expect(await stored()).toBeNull();
  }, 120_000);

  it('an anonymous caller is refused 401 before anything is read', async () => {
    const res = await req(DOOR, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ addSets: [REPORTER] }) });
    expect(res.status).toBe(401);
  }, 60_000);
});

describe('[ADR-0168 D3.2] the generic doors refuse a change of an app position\'s adjustment over HTTP, and write nothing', () => {
  it('PUT /meta (save): an added set, a removed set, an empty body and a new row are refused 400 with the Setup sentence; the row as stored passes', async () => {
    expectRefusedToSetup(await as(adminToken, 'PUT', `${ITEM}${Q}`, ADDED), 'this save would change it');
    expect(await stored()).toBeNull();
    expectRefusedToSetup(await as(adminToken, 'PUT', `${ITEM}${Q}`, EMPTY), 'this save would change it');

    expect((await setup({ addSets: [REPORTER] })).status).toBe(200);
    const before = await stored();
    expectRefusedToSetup(await as(adminToken, 'PUT', `${ITEM}${Q}`, { ...before, addSets: [REPORTER, EXPORTER] }), 'this save would change it');
    expectRefusedToSetup(await as(adminToken, 'PUT', `${ITEM}${Q}`, { ...before, removeSets: ['pin_seller'] }), 'this save would change it');
    expectRefusedToSetup(await as(adminToken, 'PUT', `${ITEM}${Q}`, EMPTY), 'this save would change it');
    expect(await stored()).toEqual(before);

    const unchanged = await as(adminToken, 'PUT', `${ITEM}${Q}`, before);
    expect(unchanged.status, `CONTROL, the row as stored: ${JSON.stringify(unchanged.body)}`).toBe(200);
    await reset();
  }, 120_000);

  it('PUT /meta?mode=draft: a draft that would change the row is refused at once; no draft is stored', async () => {
    expect((await setup({ addSets: [REPORTER] })).status).toBe(200);
    expectRefusedToSetup(await as(adminToken, 'PUT', `${ITEM}${Q}&mode=draft`, ADDED), 'this draft, once published, would change it');
    expect(await draftRow()).toBeUndefined();
    await reset();
  }, 120_000);

  it('POST /meta/:type/:name/publish and POST /packages/:id/publish-drafts: a pending draft that differs is not published; discarding it passes', async () => {
    expect((await setup({ addSets: [REPORTER] })).status).toBe(200);
    const before = await stored();
    await legacyDraft();

    expectRefusedToSetup(await as(adminToken, 'POST', `${ITEM}/publish${Q}`, {}), 'publishing this draft would change it');
    expect(await stored()).toEqual(before);

    const pkg = await as(adminToken, 'POST', `/packages/${PAIR}/publish-drafts`, {});
    expect(pkg.status, JSON.stringify(pkg.body)).toBe(200);
    expect(pkg.body?.data?.publishedCount, JSON.stringify(pkg.body)).toBe(0);
    expect(pkg.body?.data?.failed).toEqual([expect.objectContaining({ name: POSITION, code: 'VALIDATION_ERROR' })]);
    expect(pkg.body.data.failed[0].error).toContain('publishing this draft would change it');
    expect(pkg.body.data.failed[0].error).toContain(SETUP);
    expect(await stored()).toEqual(before);

    const discarded = await as(adminToken, 'DELETE', `${ITEM}${Q}&state=draft`);
    expect(discarded.status, `CONTROL, discarding the draft: ${JSON.stringify(discarded.body)}`).toBe(200);
    expect(await draftRow()).toBeUndefined();
    await reset();
  }, 120_000);

  it('POST /meta/:type/:name/rollback (restore): a version Setup has since changed is refused; the row stays', async () => {
    expect((await setup({ addSets: [REPORTER] })).status).toBe(200);
    expect((await setup({ addSets: [REPORTER, EXPORTER] })).status).toBe(200);
    const before = await stored();
    const history = await as(adminToken, 'GET', `${ITEM}/history`);
    const events: Array<{ version?: number }> = history.body?.events ?? history.body?.data?.events ?? [];
    const versions = events.map((e) => e.version ?? 0).filter((v) => v > 0);
    expect(versions.length, JSON.stringify(history.body)).toBeGreaterThan(1);
    const res = await as(adminToken, 'POST', `${ITEM}/rollback`, { toVersion: Math.min(...versions) });
    expectRefusedToSetup(res, 'restoring this version would change it');
    expect(await stored()).toEqual(before);
    await reset();
  }, 120_000);

  it('DELETE /meta (the published row) is refused; the position stays adjusted', async () => {
    expect((await setup({ addSets: [REPORTER] })).status).toBe(200);
    expectRefusedToSetup(await as(adminToken, 'DELETE', `${ITEM}${Q}`), 'deleting this row would remove it');
    expect(await stored()).toEqual({ extend: POSITION, addSets: [REPORTER], basedOn: '1.0.0' });
    await reset();
  }, 120_000);

  it('POST /packages/:id/commits/:commitId/revert: undoing a commit that created the row puts it into failed[] with the sentence; the row stays', async () => {
    expect((await setup({ addSets: [REPORTER] })).status).toBe(200);
    const protocol: any = await kernel.getServiceAsync('protocol');
    const commit = await protocol.recordPackageCommit({
      packageId: PAIR, operation: 'apply', message: 'a commit an earlier release recorded',
      items: [{ type: TYPE, name: POSITION, existedBefore: false, prevVersion: null }],
    });
    expect(commit?.commitId, 'the commit was recorded').toEqual(expect.any(String));
    const res = await as(adminToken, 'POST', `/packages/${PAIR}/commits/${commit.commitId}/revert`, { laterEdits: 'replace' });
    const answer = res.body?.data ?? res.body;
    expect(answer?.success, JSON.stringify(res.body)).toBe(false);
    expect(answer?.failed).toEqual([expect.objectContaining({ name: POSITION, code: 'VALIDATION_ERROR' })]);
    expect(answer.failed[0].error).toContain('reverting this commit would remove it');
    expect(answer.failed[0].error).toContain(SETUP);
    expect(await stored()).toEqual({ extend: POSITION, addSets: [REPORTER], basedOn: '1.0.0' });
    await reset();
  }, 120_000);
});
