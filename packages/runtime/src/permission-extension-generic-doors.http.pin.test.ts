// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] Only the Setup door writes an app permission set's
 * adjustment, OVER HTTP on a real server: every generic door refuses a change
 * of the `permission_extension` row and points to Setup → Permission sets,
 * and Setup's own round trip (save, save again, restore a cell, restore all,
 * save again) still works.
 *
 * The judge is `protocol-permission-set-adjustment-judge.ts` and the Setup
 * door's one write `protocol-permission-set-adjustment-write.ts`
 * (`@objectstack/metadata-protocol`). The doors refused here, each answering
 * `400 VALIDATION_ERROR` with the Setup sentence and writing nothing:
 *
 *  - `PUT /meta/permission_extension/:name?package=` (save) and `?mode=draft`;
 *  - `POST /meta/permission_extension/:name/publish` (draft promotion) and
 *    `POST /packages/:id/publish-drafts` (the package publish of the same draft);
 *  - `POST /meta/permission_extension/:name/rollback` (restore);
 *  - `DELETE /meta/permission_extension/:name?package=` (the published row;
 *    discarding a draft passes);
 *  - `POST /packages/:id/commits/:commitId/revert` (the commit that created
 *    the row: `failed[]` with the sentence).
 *
 * Two states only an earlier release could leave are placed by hand, since
 * no door writes them now: a pending draft that differs from the published
 * row (an equal draft, its stored body then changed in the store), and a
 * package commit that created the row (recorded through the protocol's own
 * commit ledger write).
 *
 * Composition: the adjustment door pin's (`permission-set-adjustment-door.http.pin.test.ts`),
 * the plugin set `@objectstack/verify`'s `bootStack` uses, with an app that
 * ships one object and one permission set. Every answer is read off the HTTP
 * app: `status`, and the code the door answers (the `/meta` doors' flat
 * `{ error, code }`, the batch doors' `failed[]`).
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
const SET = 'pin_seller';
const DOOR = `/security/permission-sets/${SET}/adjustment`;
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const OBJECT = 'pin_psa_deal';
const DEAL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true };

const PIN_APP: any = {
  // A namespace, so the door can ensure the app's `.custom` pair (ADR-0146 D3).
  manifest: { id: 'com.pin.psa', name: 'Permission-set adjustment door pins', version: '1.0.0', namespace: 'pin' },
  objects: [{ name: OBJECT, label: 'Pin deal', fields: { title: { type: 'text', label: 'Title' } } }],
  permissions: [{ name: SET, label: 'Pin seller', objects: { [OBJECT]: DEAL } }],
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
  await kernel.use(new AuthPlugin({ secret: 'permission-extension-generic-doors-http-secret' }));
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

const PAIR = 'com.pin.psa.custom';
const TYPE = 'permission_extension';
const ITEM = `/meta/${TYPE}/${SET}`;
const Q = `?package=${PAIR}`;
const SETUP = 'Setup → Permission sets';
/** The app's set with `allowDelete` ticked: a widening the Setup door would ask to confirm. */
const WIDENED = { extend: SET, package: 'com.pin.psa', objects: { [OBJECT]: { allowDelete: true } } };
/** An adjustment of nothing: the item judge would prescribe the delete. */
const EMPTY = { extend: SET, package: 'com.pin.psa' };

const setup = (objects: Record<string, unknown>, confirmWidening = false) =>
  as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: { ...DEAL, ...objects } } }, ...(confirmWidening ? { confirmWidening } : {}) });
/** The stored row as the item read serves it, without its envelope; `null` when there is none. */
async function stored(): Promise<any> {
  const read = await as(adminToken, 'GET', `${ITEM}${Q}`);
  if (read.status === 404) return null;
  expect(read.status, JSON.stringify(read.body)).toBe(200);
  const item = read.body?.item ?? read.body?.data?.item;
  return item ? Object.fromEntries(Object.entries(item).filter(([k]) => !k.startsWith('_'))) : null;
}
function expectRefusedToSetup(res: { status: number; body: any }, act: string) {
  expect(res.status, JSON.stringify(res.body)).toBe(400);
  // The /meta doors answer the flat `{ error, code }` shape.
  const message = typeof res.body?.error === 'string' ? res.body.error : res.body?.error?.message;
  expect(res.body?.code ?? res.body?.error?.code, JSON.stringify(res.body)).toBe('VALIDATION_ERROR');
  expect(message).toContain(act);
  expect(message).toContain(SETUP);
}
/** Put the set back to the app's own through Setup, so each case starts clean. */
async function reset() {
  const res = await setup({}, true);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(await stored()).toBeNull();
}
/** The engine row of the pair's pending draft. */
async function draftRow(): Promise<any> {
  const ql: any = await kernel.getServiceAsync('objectql');
  const rows = await ql.find('sys_metadata', { where: { type: TYPE, name: SET, package_id: PAIR, state: 'draft' }, context: { isSystem: true } });
  return rows?.[0];
}
/**
 * A pending draft that differs from the published row, as an earlier release
 * could leave it: a draft equal to the published row (which the doors store),
 * its body then changed in the store.
 */
async function legacyDraft(): Promise<void> {
  const published = await stored();
  const saved = await as(adminToken, 'PUT', `${ITEM}${Q}&mode=draft`, published);
  expect(saved.status, `a draft that changes nothing is stored: ${JSON.stringify(saved.body)}`).toBe(200);
  const row = await draftRow();
  expect(row, 'the pending draft row').toBeTruthy();
  const ql: any = await kernel.getServiceAsync('objectql');
  await ql.update('sys_metadata', { id: row.id, metadata: JSON.stringify(WIDENED) }, { where: { id: row.id }, context: { isSystem: true } });
}

describe('[ADR-0168 D3.3] Setup still adjusts the set over HTTP: save, save again, restore a cell, restore all, save again', () => {
  it('each step answers 200 and the stored row is the cells that differ; the item read says Setup-only', async () => {
    const first = await setup({ allowExport: false });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body?.data?.outcome).toBe('saved');
    expect((await stored())?.objects).toEqual({ [OBJECT]: { allowExport: false } });

    const read = await as(adminToken, 'GET', `${ITEM}${Q}`);
    const envelope = read.body?.data ?? read.body;
    expect({ lock: envelope?.lock, editable: envelope?.editable, deletable: envelope?.deletable })
      .toEqual({ lock: 'full', editable: false, deletable: false });
    expect(envelope?.lockReason).toContain(SETUP);

    const again = await setup({ allowExport: false, allowCreate: false });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect((await stored())?.objects).toEqual({ [OBJECT]: { allowExport: false, allowCreate: false } });

    const oneCell = await setup({ allowExport: false }, true);
    expect(oneCell.status, JSON.stringify(oneCell.body)).toBe(200);
    expect((await stored())?.objects).toEqual({ [OBJECT]: { allowExport: false } });

    const all = await setup({}, true);
    expect(all.status, JSON.stringify(all.body)).toBe(200);
    expect(all.body?.data?.outcome).toBe('deleted');
    expect(await stored()).toBeNull();

    const afterDelete = await setup({ allowDelete: true }, true);
    expect(afterDelete.status, JSON.stringify(afterDelete.body)).toBe(200);
    expect((await stored())?.objects).toEqual({ [OBJECT]: { allowDelete: true } });
    await reset();
  }, 120_000);
});

describe('[ADR-0168 D3.3] the generic doors refuse a change of an app set\'s adjustment over HTTP, and write nothing', () => {
  it('PUT /meta (save): a widening, a narrowing, an empty body and a new row are refused 400 with the Setup sentence; the row as stored passes', async () => {
    const created = await as(adminToken, 'PUT', `${ITEM}${Q}`, WIDENED);
    expectRefusedToSetup(created, 'this save would change it');
    expect(await stored()).toBeNull();
    // An adjustment of nothing hears the Setup sentence too, never the item
    // judge's "delete the row" remedy: that delete is a door this rule closes.
    const empty = await as(adminToken, 'PUT', `${ITEM}${Q}`, EMPTY);
    expectRefusedToSetup(empty, 'this save would change it');
    expect(JSON.stringify(empty.body)).not.toContain('delete the row');

    expect((await setup({ allowExport: false })).status).toBe(200);
    const before = await stored();
    expectRefusedToSetup(await as(adminToken, 'PUT', `${ITEM}${Q}`, { ...before, objects: { [OBJECT]: { allowExport: false, allowDelete: true } } }), 'this save would change it');
    expectRefusedToSetup(await as(adminToken, 'PUT', `${ITEM}${Q}`, { ...before, objects: { [OBJECT]: { allowExport: false, allowEdit: false } } }), 'this save would change it');
    expect(await stored()).toEqual(before);
    const emptied = await as(adminToken, 'PUT', `${ITEM}${Q}`, EMPTY);
    expectRefusedToSetup(emptied, 'this save would change it');
    expect(JSON.stringify(emptied.body)).not.toContain('delete the row');
    expect(await stored()).toEqual(before);

    const unchanged = await as(adminToken, 'PUT', `${ITEM}${Q}`, before);
    expect(unchanged.status, `CONTROL, the row as stored: ${JSON.stringify(unchanged.body)}`).toBe(200);
    await reset();
  }, 120_000);

  it('PUT /meta?mode=draft: a draft that would change the row is refused at once; no draft is stored', async () => {
    expect((await setup({ allowExport: false })).status).toBe(200);
    expectRefusedToSetup(await as(adminToken, 'PUT', `${ITEM}${Q}&mode=draft`, WIDENED), 'this draft, once published, would change it');
    expect(await draftRow()).toBeUndefined();
    await reset();
  }, 120_000);

  it('POST /meta/:type/:name/publish and POST /packages/:id/publish-drafts: a pending draft that differs is not published; discarding it passes', async () => {
    expect((await setup({ allowExport: false })).status).toBe(200);
    const before = await stored();
    await legacyDraft();

    expectRefusedToSetup(await as(adminToken, 'POST', `${ITEM}/publish${Q}`, {}), 'publishing this draft would change it');
    expect(await stored()).toEqual(before);

    const pkg = await as(adminToken, 'POST', `/packages/${PAIR}/publish-drafts`, {});
    // The batch answers 200 with the row in `failed[]`, as for any refused member.
    expect(pkg.status, JSON.stringify(pkg.body)).toBe(200);
    expect(pkg.body?.data?.publishedCount, JSON.stringify(pkg.body)).toBe(0);
    expect(pkg.body?.data?.failed).toEqual([expect.objectContaining({ name: SET, code: 'VALIDATION_ERROR' })]);
    expect(pkg.body.data.failed[0].error).toContain('publishing this draft would change it');
    expect(pkg.body.data.failed[0].error).toContain(SETUP);
    expect(await stored()).toEqual(before);

    const discarded = await as(adminToken, 'DELETE', `${ITEM}${Q}&state=draft`);
    expect(discarded.status, `CONTROL, discarding the draft: ${JSON.stringify(discarded.body)}`).toBe(200);
    expect(await draftRow()).toBeUndefined();
    await reset();
  }, 120_000);

  it('POST /meta/:type/:name/rollback (restore): a version Setup has since changed is refused; the row stays', async () => {
    expect((await setup({ allowExport: false })).status).toBe(200);
    expect((await setup({ allowExport: false, allowCreate: false })).status).toBe(200);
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

  it('DELETE /meta (the published row) is refused; the set stays adjusted', async () => {
    expect((await setup({ allowExport: false })).status).toBe(200);
    expectRefusedToSetup(await as(adminToken, 'DELETE', `${ITEM}${Q}`), 'deleting this row would remove it');
    expect((await stored())?.objects).toEqual({ [OBJECT]: { allowExport: false } });
    await reset();
  }, 120_000);

  it('POST /packages/:id/commits/:commitId/revert: undoing a commit that created the row puts it into failed[] with the sentence; the row stays', async () => {
    expect((await setup({ allowExport: false })).status).toBe(200);
    const protocol: any = await kernel.getServiceAsync('protocol');
    const commit = await protocol.recordPackageCommit({
      packageId: PAIR, operation: 'apply', message: 'a commit an earlier release recorded',
      items: [{ type: TYPE, name: SET, existedBefore: false, prevVersion: null }],
    });
    expect(commit?.commitId, 'the commit was recorded').toEqual(expect.any(String));
    const res = await as(adminToken, 'POST', `/packages/${PAIR}/commits/${commit.commitId}/revert`, { laterEdits: 'replace' });
    const answer = res.body?.data ?? res.body;
    expect(answer?.success, JSON.stringify(res.body)).toBe(false);
    expect(answer?.failed).toEqual([expect.objectContaining({ name: SET, code: 'VALIDATION_ERROR' })]);
    expect(answer.failed[0].error).toContain('reverting this commit would remove it');
    expect(answer.failed[0].error).toContain(SETUP);
    expect((await stored())?.objects).toEqual({ [OBJECT]: { allowExport: false } });
    await reset();
  }, 120_000);
});
