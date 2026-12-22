// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D4.7] A stored pair adjustment row whose body cannot be read is
 * unreadable at every door, OVER HTTP on a real server, for each of the three
 * stored shapes (`object_extension`, `position_extension`,
 * `permission_extension`). With the row's stored bytes corrupted at the store
 * (the body does not parse; its stamp is kept, as a corruption leaves it):
 *
 *  - the list read and the item read answer 200 and serve the row as its
 *    target (`extend`) with a `_diagnostics` verdict naming it unreadable
 *    (`code: 'unreadable_body'`), no key of the body; never 503;
 *  - the read serves the target closed meanwhile, never the app's value: the
 *    object `private`, the position and the set as the pair's unreadable row;
 *  - `object_extension`: the generic DELETE answers 200 and the app's value
 *    comes back; the Setup default-visibility PUT replaces the row; then save
 *    again and restore the app's value;
 *  - `position_extension` and `permission_extension`: only Setup writes the
 *    row, a deletion included, so the generic DELETE answers the Setup
 *    refusal (400, not 503) and the Setup adjustment door replaces the row;
 *    then save again, restore, and read the app's value back (no row).
 *
 * …and WHEN THE BOOT HYDRATION READS THE STORE AGAIN on this kernel (the
 * loader re-invoked after the row's registration is withdrawn; the boot from
 * an empty registry is pinned in `@objectstack/metadata-protocol`,
 * `protocol-diff-delete-load.unreadable-pair-row.test.ts`): it serves an
 * unreadable `permission_extension` row closed, as it does the other two shapes, for
 * each body that cannot be read (it does not parse, it names no set, it is
 * not an object). The set grants nothing until the row is repaired, the boot
 * names the row once at `error`, and the Setup door then restores the app's
 * set.
 *
 * The doors' shared reading is `protocol-unreadable-pair-row.ts` and
 * `unreadable-pair-row-body.ts` (`@objectstack/metadata-protocol`).
 *
 * Composition: the Setup doors' pins' plugin set
 * (`object-default-visibility-door.http.pin.test.ts`,
 * `position-extension-generic-doors.http.pin.test.ts`), with an app that ships
 * one object, two permission sets and one position.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { ObjectKernel, createSecurityCatalogReader } from '@objectstack/core';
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
const ADMIN = { email: 'admin@objectos.ai', password: 'admin123' };
const APP_ID = 'com.pin.upr';
const PAIR = `${APP_ID}.custom`;
const OBJECT = 'pin_upr_deal';
const SET = 'pin_upr_seller';
const OTHER_SET = 'pin_upr_reporter';
const POSITION = 'pin_upr_rep';
const DEAL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true };
/** Bytes that do not parse: the stored body of a corrupted row. */
const CORRUPT = '{not json';

const PIN_APP: any = {
  // A namespace, so the doors can ensure the app's `.custom` pair (ADR-0146 D3).
  manifest: { id: APP_ID, name: 'Unreadable pair row door pins', version: '1.0.0', namespace: 'pin' },
  objects: [{ name: OBJECT, label: 'Pin deal', sharingModel: 'public_read', fields: { title: { type: 'text', label: 'Title' } } }],
  permissions: [
    { name: SET, label: 'Pin seller', objects: { [OBJECT]: DEAL } },
    { name: OTHER_SET, label: 'Pin reporter', objects: { [OBJECT]: { allowRead: true } } },
  ],
  positions: [{ name: POSITION, label: 'Pin rep', permissionSets: [SET] }],
};

let kernel: any;
let httpServer: any;
let app: any;
let adminToken: string;
let prevNodeEnv: string | undefined;

const req = (path: string, init?: RequestInit) => app.request(`${ORIGIN}${API}${path}`, init);
async function as(method: string, path: string, payload?: unknown): Promise<{ status: number; body: any }> {
  const res: Response = await req(path, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
  });
  const text = await res.text();
  let body: any;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: res.status, body };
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
  await kernel.use(new AuthPlugin({ secret: 'unreadable-pair-row-doors-http-secret' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(PIN_APP)));
  await kernel.use(new SharingServicePlugin());
  await kernel.use(createRestApiPlugin({}));
  await kernel.use(createDispatcherPlugin({}));
  await kernel.bootstrap();

  httpServer = await kernel.getServiceAsync('http-server');
  app = httpServer.getRawApp();
  const res = await req('/auth/sign-in/email', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ADMIN),
  });
  if (!res.ok) throw new Error(`pin signIn failed: ${res.status} ${await res.text()}`);
  adminToken = ((await res.json()) as any).token;
}, BOOT_TIMEOUT);

afterAll(async () => {
  try { await httpServer?.close?.(); } catch { /* best-effort */ }
  try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;
}, 60_000);

/** The pair's active stored row of `type`/`name`, as the engine holds it (`undefined`: none). */
async function storedRow(type: string, name: string): Promise<any> {
  const ql: any = await kernel.getServiceAsync('objectql');
  const rows = await ql.find('sys_metadata', { where: { type, name, package_id: PAIR, state: 'active' }, context: { isSystem: true } });
  return rows?.[0];
}
/** Corrupt the stored bytes of the row, as a store-level corruption leaves it: the stamp is kept. */
async function corrupt(type: string, name: string): Promise<void> {
  const row = await storedRow(type, name);
  expect(row, `a stored ${type} row to corrupt`).toBeTruthy();
  const ql: any = await kernel.getServiceAsync('objectql');
  await ql.update('sys_metadata', { id: row.id, metadata: CORRUPT }, { where: { id: row.id }, context: { isSystem: true } });
  expect((await storedRow(type, name)).metadata).toBe(CORRUPT);
}
/** The stored row's body, parsed: the replaced row parses again. */
async function storedBody(type: string, name: string): Promise<any> {
  const row = await storedRow(type, name);
  return row === undefined ? undefined : (typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata);
}

/** The list and item reads name the row unreadable: 200, its target, the verdict, nothing of the body. */
async function expectNamedUnreadable(type: string, name: string): Promise<void> {
  const list = await as('GET', `/meta/${type}`);
  expect(list.status, JSON.stringify(list.body)).toBe(200);
  const listed = (list.body?.items ?? list.body?.data?.items ?? []).find((i: any) => i.extend === name);
  const item = await as('GET', `/meta/${type}/${name}?package=${PAIR}`);
  expect(item.status, JSON.stringify(item.body)).toBe(200);
  const served = item.body?.item ?? item.body?.data?.item;
  for (const entry of [listed, served]) {
    expect(entry, JSON.stringify(list.body)).toBeTruthy();
    expect(entry._diagnostics?.valid).toBe(false);
    expect(entry._diagnostics?.errors?.[0]?.code).toBe('unreadable_body');
    expect(entry._diagnostics?.errors?.[0]?.message).toContain('cannot be read');
    // No key of the stored body: only the target and the envelope.
    expect(Object.keys(entry).filter((k) => !k.startsWith('_'))).toEqual(['extend']);
  }
}

function expectRefusedToSetup(res: { status: number; body: any }, setupPage: string) {
  expect(res.status, JSON.stringify(res.body)).toBe(400);
  const message = typeof res.body?.error === 'string' ? res.body.error : res.body?.error?.message;
  expect(res.body?.code ?? res.body?.error?.code, JSON.stringify(res.body)).toBe('VALIDATION_ERROR');
  expect(message).toContain(setupPage);
}

const VISIBILITY = `/security/object-default-visibility/${OBJECT}`;
const POSITION_DOOR = `/security/positions/${POSITION}/adjustment`;
const SET_DOOR = `/security/permission-sets/${SET}/adjustment`;

describe('[ADR-0168 D4.7] an unreadable object_extension row over HTTP', () => {
  it('reads name it and serve the object private; the generic DELETE answers 200 and the app\'s value comes back', async () => {
    const seeded = await as('PUT', VISIBILITY, { sharingModel: 'private' });
    expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
    await corrupt('object_extension', OBJECT);

    await expectNamedUnreadable('object_extension', OBJECT);
    const entry = await as('GET', VISIBILITY);
    expect(entry.status, JSON.stringify(entry.body)).toBe(200);
    expect(entry.body?.data).toMatchObject({ effective: 'private', unreadable: true });

    const deleted = await as('DELETE', `/meta/object_extension/${OBJECT}?package=${PAIR}`);
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
    expect(await storedRow('object_extension', OBJECT)).toBeUndefined();
    const back = await as('GET', VISIBILITY);
    expect(back.body?.data).toMatchObject({ effective: 'public_read', appDefault: 'public_read', adjusted: false });
  });

  it('the Setup PUT replaces the row; then save again and restore the app\'s value', async () => {
    expect((await as('PUT', VISIBILITY, { sharingModel: 'private' })).status).toBe(200);
    await corrupt('object_extension', OBJECT);

    // The value the corrupted row held: the write still replaces the bytes.
    const replaced = await as('PUT', VISIBILITY, { sharingModel: 'private' });
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200);
    expect(await storedBody('object_extension', OBJECT)).toEqual({ extend: OBJECT, sharingModel: 'private', basedOn: '1.0.0' });
    expect((await as('GET', VISIBILITY)).body?.data).toMatchObject({ effective: 'private', adjusted: true });
    expect((await as('GET', VISIBILITY)).body?.data?.unreadable).toBeUndefined();

    const again = await as('PUT', VISIBILITY, { sharingModel: 'private' });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    const restored = await as('PUT', VISIBILITY, { sharingModel: null });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(await storedRow('object_extension', OBJECT)).toBeUndefined();
    expect((await as('GET', VISIBILITY)).body?.data).toMatchObject({ effective: 'public_read', adjusted: false });
  });
});

describe('[ADR-0168 D4.7] an unreadable position_extension row over HTTP: Setup is the repair door', () => {
  it('reads name it and the position stands closed; the generic DELETE is refused to Setup; the Setup door replaces it', async () => {
    const seeded = await as('PUT', POSITION_DOOR, { addSets: [{ name: OTHER_SET, package: APP_ID }] });
    expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
    await corrupt('position_extension', POSITION);

    await expectNamedUnreadable('position_extension', POSITION);
    // Served closed in the registry the security catalog reads, never the app's sets.
    const ql: any = await kernel.getServiceAsync('objectql');
    const registered = (ql.registry.listItems('position_extension') ?? []).filter((i: any) => i.name === POSITION);
    expect(registered.map((i: any) => i._unreadableBody === true)).toEqual([true]);

    expectRefusedToSetup(await as('DELETE', `/meta/position_extension/${POSITION}?package=${PAIR}`), 'Setup → Positions');
    expect((await storedRow('position_extension', POSITION)).metadata).toBe(CORRUPT);

    const replaced = await as('PUT', POSITION_DOOR, { addSets: [{ name: OTHER_SET, package: APP_ID }] });
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200);
    expect(await storedBody('position_extension', POSITION)).toMatchObject({ extend: POSITION, addSets: [{ name: OTHER_SET, package: APP_ID }] });

    const again = await as('PUT', POSITION_DOOR, { removeSets: [SET] });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body?.data?.outcome).toBe('saved');
    const restored = await as('PUT', POSITION_DOOR, {});
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body?.data?.outcome).toBe('deleted');
    expect((await as('GET', `/meta/position_extension/${POSITION}?package=${PAIR}`)).status).toBe(404);
  });

  it('restoring the app\'s default deletes an unreadable row through the Setup door', async () => {
    expect((await as('PUT', POSITION_DOOR, { removeSets: [SET] })).status).toBe(200);
    await corrupt('position_extension', POSITION);
    const restored = await as('PUT', POSITION_DOOR, {});
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body?.data?.outcome).toBe('deleted');
    expect(await storedRow('position_extension', POSITION)).toBeUndefined();
  });
});

describe('[ADR-0168 D4.7] an unreadable permission_extension row over HTTP: Setup is the repair door', () => {
  const tightened = { permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false } } } };
  const appsOwn = { permissionSet: { objects: { [OBJECT]: DEAL } }, confirmWidening: true };

  it('reads name it and the set grants nothing; the generic DELETE is refused to Setup; the Setup door replaces it', async () => {
    const seeded = await as('PUT', SET_DOOR, tightened);
    expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
    await corrupt('permission_extension', SET);

    await expectNamedUnreadable('permission_extension', SET);
    const ql: any = await kernel.getServiceAsync('objectql');
    const registered = (ql.registry.listItems('permission_extension') ?? []).filter((i: any) => i.name === SET);
    expect(registered.map((i: any) => i._unreadableBody === true)).toEqual([true]);

    expectRefusedToSetup(await as('DELETE', `/meta/permission_extension/${SET}?package=${PAIR}`), 'Setup → Permission sets');
    expect((await storedRow('permission_extension', SET)).metadata).toBe(CORRUPT);

    // The set grants nothing meanwhile, so the edit widens it and is confirmed.
    const replaced = await as('PUT', SET_DOOR, { ...tightened, confirmWidening: true });
    expect(replaced.status, JSON.stringify(replaced.body)).toBe(200);
    expect(await storedBody('permission_extension', SET)).toMatchObject({ extend: SET, objects: { [OBJECT]: { allowExport: false } } });

    const again = await as('PUT', SET_DOOR, { permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false, allowEdit: false } } } });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body?.data?.outcome).toBe('saved');
    const restored = await as('PUT', SET_DOOR, appsOwn);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body?.data?.outcome).toBe('deleted');
    expect((await as('GET', `/meta/permission_extension/${SET}?package=${PAIR}`)).status).toBe(404);
  });
});

describe('[ADR-0168 D4.7] an unreadable permission_extension row when the boot hydration runs again: it is served closed', () => {
  const tightened = { permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false } } } };
  const appsOwn = { permissionSet: { objects: { [OBJECT]: DEAL } }, confirmWidening: true };
  /** Bodies that cannot be read, as the boot reads them. */
  const BODIES = [
    { label: 'a body that does not parse', bytes: CORRUPT },
    { label: 'a body that names no set', bytes: `{"note":"no extend","fields":{"${OBJECT}.amount":{"readable":false}},"tabPermissions":{"crm_desk":"hidden"}}`, fields: [`${OBJECT}.amount`], tabs: ['crm_desk'] },
    { label: 'a body that is not an object', bytes: '[1,2]' },
  ] as const;

  afterEach(() => { vi.restoreAllMocks(); });

  /** The set's object cells as the security catalog serves them from the registry. */
  async function servedCells(): Promise<unknown> {
    const ql: any = await kernel.getServiceAsync('objectql');
    const catalog = createSecurityCatalogReader({ registry: ql.registry, metadata: { get: () => undefined, list: () => [] } } as never);
    return ((await catalog.resolve('permission', SET)) as any)?.definition?.objects ?? null;
  }
  /** The fields and tabs the served set closes, from the same read. */
  async function closedNames(): Promise<{ fields: string[]; tabs: string[] }> {
    const ql: any = await kernel.getServiceAsync('objectql');
    const catalog = createSecurityCatalogReader({ registry: ql.registry, metadata: { get: () => undefined, list: () => [] } } as never);
    const definition = ((await catalog.resolve('permission', SET)) as any)?.definition;
    return { fields: Object.keys(definition?.fields ?? {}), tabs: Object.keys(definition?.tabPermissions ?? {}) };
  }
  const registeredRows = async () => {
    const ql: any = await kernel.getServiceAsync('objectql');
    return (ql.registry.listItems('permission_extension') ?? []).filter((i: any) => i.name === SET);
  };

  for (const body of BODIES) {
    it(`${body.label}: the set grants nothing after the boot hydration, the row is named, and Setup restores the app's set`, async () => {
      const seeded = await as('PUT', SET_DOOR, tightened);
      expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
      expect(await servedCells()).toEqual(tightened.permissionSet.objects);

      const row = await storedRow('permission_extension', SET);
      const ql: any = await kernel.getServiceAsync('objectql');
      await ql.update('sys_metadata', { id: row.id, metadata: body.bytes }, { where: { id: row.id }, context: { isSystem: true } });
      expect((await storedRow('permission_extension', SET)).metadata).toBe(body.bytes);

      // As a new process starts: its registry holds no stored row until the boot hydration reads the store.
      ql.registry.unregisterItem('permission_extension', SET);
      expect(await registeredRows()).toEqual([]);
      const errors: string[] = [];
      vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errors.push(a.map(String).join(' ')); });
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const protocol: any = await kernel.getServiceAsync('protocol');
      // The boot hydration reads the store in the plugin's start, before any request exists; once the
      // kernel is up the security middleware asks every read for a principal, so the pin hands the
      // hydration's own reads the system opt-in the boot has.
      const find = ql.find.bind(ql);
      vi.spyOn(ql, 'find').mockImplementation((...args: unknown[]) => {
        const [object, query, ...rest] = args as [string, Record<string, unknown> | undefined, ...unknown[]];
        const asBoot = object.startsWith('sys_metadata') && query?.context === undefined;
        return find(object, asBoot ? { ...query, context: { isSystem: true } } : query, ...rest);
      });
      const result = await protocol.loadMetaFromDb();
      expect(result.storeUnavailable).toBe(false);

      expect((await registeredRows()).map((i: any) => i._unreadableBody === true)).toEqual([true]);
      expect(await servedCells()).toEqual({});
      const keptClosed = 'fields' in body ? { fields: [...body.fields], tabs: [...body.tabs] } : { fields: [], tabs: [] };
      expect(await closedNames()).toEqual(keptClosed);
      const named = errors.filter((l) => l.includes('[metadata_extension_unreadable]') && l.includes(`permission_extension/${SET}`));
      expect(named).toHaveLength(1);
      expect(named[0]).toContain('Setup → Permission sets');
      vi.restoreAllMocks();

      // The reads name it, and listing does not reopen what the boot closed.
      await expectNamedUnreadable('permission_extension', SET);
      expect(await servedCells()).toEqual({});
      expect(await closedNames()).toEqual(keptClosed);

      const restored = await as('PUT', SET_DOOR, appsOwn);
      expect(restored.status, JSON.stringify(restored.body)).toBe(200);
      expect(restored.body?.data?.outcome).toBe('deleted');
      expect(await storedRow('permission_extension', SET)).toBeUndefined();
      expect(await servedCells()).toEqual({ [OBJECT]: DEAL });
    });
  }
});

/**
 * [#42497] The same doors for the two rows the cases above leave out:
 *
 *  - a body that PARSES and still cannot be read, because it names no target
 *    or is not an object. The type's own reason function calls it unreadable,
 *    so the Setup write replaces it as it replaces a body that does not parse;
 *  - a row stored with NO STAMP (`checksum` null). No writer in this
 *    repository leaves one, so it is made here by hand; its doors answer as a
 *    stamped row's do.
 *
 * Until the repair lands the object is served `private`: read before every
 * repair. The body the hand edit left names a wider `sharingModel`, so a door
 * that took a value from it would show.
 */
describe('[ADR-0168 D4.7] each door repairs an unreadable pair row, whatever makes it unreadable', () => {
  const WIDER = 'public_read_write';
  const TARGETLESS = JSON.stringify({ sharingModel: WIDER, basedOn: '1.0.0', fields: { note__c: { type: 'text', label: 'Note' } } });
  const BODIES = [
    { label: 'a body that does not parse', bytes: CORRUPT },
    { label: 'a body that names no target', bytes: TARGETLESS },
    { label: 'a body that is not an object', bytes: '[1,2]' },
  ] as const;
  const STAMPS = [
    { label: 'its stamp kept', patch: {} },
    { label: 'no stamp', patch: { checksum: null } },
  ] as const;
  const ROWS = BODIES.flatMap((b) => STAMPS.map((s) => ({ label: `${b.label}, ${s.label}`, bytes: b.bytes, patch: s.patch })));

  /** No case inherits another's row: what a refused repair left stored is taken off the store and the registry. */
  afterEach(async () => {
    const ql: any = await kernel.getServiceAsync('objectql');
    const sys = { isSystem: true };
    for (const [type, name] of [['object_extension', OBJECT], ['position_extension', POSITION], ['permission_extension', SET]] as const) {
      const left = await ql.find('sys_metadata', { where: { type, name, package_id: PAIR }, context: sys });
      for (const row of left ?? []) await ql.delete('sys_metadata', { where: { id: row.id }, context: sys });
      if (type === 'object_extension') ql.registry.withdrawObjectExtension(name, PAIR);
      else ql.registry.unregisterItem(type, name);
    }
  });

  /** Overwrite the stored row of `type`/`name` in `state`, as a hand edit of the table does. */
  async function handEdit(type: string, name: string, row: { bytes: string; patch: object }, state = 'active'): Promise<void> {
    const ql: any = await kernel.getServiceAsync('objectql');
    const sys = { isSystem: true };
    const found = (await ql.find('sys_metadata', { where: { type, name, package_id: PAIR, state }, context: sys }))?.[0];
    expect(found, `a stored ${state} ${type} row to edit`).toBeTruthy();
    await ql.update('sys_metadata', { id: found.id, metadata: row.bytes, ...row.patch }, { where: { id: found.id }, context: sys });
    const after = (await ql.find('sys_metadata', { where: { id: found.id }, context: sys }))?.[0];
    expect(after.metadata).toBe(row.bytes);
    if ('checksum' in row.patch) expect(after.checksum ?? null).toBeNull();
  }
  /** The object's default visibility, as the Setup door reads it. */
  const visibility = async () => (await as('GET', VISIBILITY)).body?.data;
  /** A stored, readable `private` adjustment of the object, then the hand edit of it. */
  async function unreadableObjectRow(row: { bytes: string; patch: object }): Promise<void> {
    const seeded = await as('PUT', VISIBILITY, { sharingModel: 'private' });
    expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
    await handEdit('object_extension', OBJECT, row);
    await expectNamedUnreadable('object_extension', OBJECT);
    expect(await visibility()).toMatchObject({ effective: 'private', unreadable: true });
  }

  for (const row of ROWS) {
    it(`object_extension, ${row.label}: the Setup PUT replaces the row with a complete body`, async () => {
      await unreadableObjectRow(row);
      // The value the row held before the edit, so a kept stamp names the very body written.
      const replaced = await as('PUT', VISIBILITY, { sharingModel: 'private' });
      expect(replaced.status, JSON.stringify(replaced.body)).toBe(200);
      expect(await storedBody('object_extension', OBJECT)).toEqual({ extend: OBJECT, sharingModel: 'private', basedOn: '1.0.0' });
      expect((await storedRow('object_extension', OBJECT)).checksum).toEqual(expect.any(String));
      const repaired = await visibility();
      expect(repaired).toMatchObject({ effective: 'private', adjusted: true });
      expect(repaired.unreadable).toBeUndefined();
      expect((await as('PUT', VISIBILITY, { sharingModel: null })).status).toBe(200);
      expect(await storedRow('object_extension', OBJECT)).toBeUndefined();
      expect(await visibility()).toMatchObject({ effective: 'public_read', adjusted: false });
    });

    it(`object_extension, ${row.label}: a wider value is still confirmed, and restoring the app's value deletes the row`, async () => {
      await unreadableObjectRow(row);
      const unconfirmed = await as('PUT', VISIBILITY, { sharingModel: WIDER });
      expect(unconfirmed.status, JSON.stringify(unconfirmed.body)).toBe(400);
      expect(unconfirmed.body?.error?.code).toBe('VALIDATION_FAILED');
      expect((await storedRow('object_extension', OBJECT)).metadata).toBe(row.bytes);
      expect(await visibility()).toMatchObject({ effective: 'private', unreadable: true });

      const restored = await as('PUT', VISIBILITY, { sharingModel: null });
      expect(restored.status, JSON.stringify(restored.body)).toBe(200);
      expect(await storedRow('object_extension', OBJECT)).toBeUndefined();
      expect(await visibility()).toMatchObject({ effective: 'public_read', adjusted: false });
    });

    it(`object_extension, ${row.label}: the generic DELETE and the generic save repair it too`, async () => {
      await unreadableObjectRow(row);
      const deleted = await as('DELETE', `/meta/object_extension/${OBJECT}?package=${PAIR}`);
      expect(deleted.status, JSON.stringify(deleted.body)).toBe(200);
      expect(await storedRow('object_extension', OBJECT)).toBeUndefined();
      expect(await visibility()).toMatchObject({ effective: 'public_read', adjusted: false });

      await unreadableObjectRow(row);
      // The row holds no value, so a save that names one is Setup's, whatever the unreadable body says.
      expectRefusedToSetup(await as('PUT', `/meta/object_extension/${OBJECT}?package=${PAIR}`, { extend: OBJECT, sharingModel: WIDER }), 'Setup → Access overview');
      expect(await visibility()).toMatchObject({ effective: 'private', unreadable: true });
      const body = { extend: OBJECT, fields: { note__c: { type: 'text', label: 'Note' } } };
      const saved = await as('PUT', `/meta/object_extension/${OBJECT}?package=${PAIR}`, body);
      expect({ status: saved.status, code: saved.body?.code ?? saved.body?.error?.code }, JSON.stringify(saved.body)).toEqual({ status: 200, code: undefined });
      expect((await as('DELETE', `/meta/object_extension/${OBJECT}?package=${PAIR}`)).status).toBe(200);
    });

    it(`object_extension, ${row.label}, on the pending draft: the Setup PUT replaces the draft beside the published row`, async () => {
      expect((await as('PUT', VISIBILITY, { sharingModel: 'private' })).status).toBe(200);
      const drafted = await as('PUT', `/meta/object_extension/${OBJECT}?package=${PAIR}&mode=draft`, { extend: OBJECT, sharingModel: 'private', fields: { note__c: { type: 'text', label: 'Note' } } });
      expect(drafted.status, JSON.stringify(drafted.body)).toBe(200);
      await handEdit('object_extension', OBJECT, row, 'draft');
      const read = await as('GET', `/meta/object_extension/${OBJECT}?package=${PAIR}&state=draft`);
      expect(read.status, JSON.stringify(read.body)).toBe(200);
      const item = read.body?.item ?? read.body?.data?.item;
      expect(Object.keys(item).filter((k) => !k.startsWith('_'))).toEqual(['extend']);
      expect(item._diagnostics?.errors?.map((e: any) => e.code)).toContain('unreadable_body');
      const saved = await as('PUT', VISIBILITY, { sharingModel: 'private' });
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      const ql: any = await kernel.getServiceAsync('objectql');
      const draft = (await ql.find('sys_metadata', { where: { type: 'object_extension', name: OBJECT, package_id: PAIR, state: 'draft' }, context: { isSystem: true } }))?.[0];
      expect(typeof draft?.metadata === 'string' ? JSON.parse(draft.metadata) : draft?.metadata).toEqual({ extend: OBJECT, sharingModel: 'private', basedOn: '1.0.0' });
      expect(await visibility()).toMatchObject({ effective: 'private', adjusted: true });
    });

    it(`position_extension, ${row.label}: the Setup door replaces the row, and restores the app's default`, async () => {
      const difference = { addSets: [{ name: OTHER_SET, package: APP_ID }] };
      for (const repair of [difference, {}]) {
        const seeded = await as('PUT', POSITION_DOOR, difference);
        expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
        await handEdit('position_extension', POSITION, row);
        await expectNamedUnreadable('position_extension', POSITION);
        const repaired = await as('PUT', POSITION_DOOR, repair);
        expect(repaired.status, JSON.stringify(repaired.body)).toBe(200);
        const stored = await storedBody('position_extension', POSITION);
        if (repair === difference) expect(stored).toEqual({ extend: POSITION, ...difference, basedOn: '1.0.0' });
        else expect(stored).toBeUndefined();
      }
    });

    it(`object_extension, ${row.label}: a draft is saved over it, and the object stays private`, async () => {
      await unreadableObjectRow(row);
      const drafted = await as('PUT', `/meta/object_extension/${OBJECT}?package=${PAIR}&mode=draft`, { extend: OBJECT, fields: { note__c: { type: 'text', label: 'Note' } } });
      expect(drafted.status, JSON.stringify(drafted.body)).toBe(200);
      expect((await storedRow('object_extension', OBJECT)).metadata).toBe(row.bytes);
      expect(await visibility()).toMatchObject({ effective: 'private', unreadable: true });
    });

    it(`${row.label}, on the draft and the published row: publishing the draft is refused and nothing changes, for each shape`, async () => {
      const ql: any = await kernel.getServiceAsync('objectql');
      for (const [type, name, door, payload] of [
        ['object_extension', OBJECT, VISIBILITY, { sharingModel: 'private' }],
        ['position_extension', POSITION, POSITION_DOOR, { removeSets: [SET] }],
        ['permission_extension', SET, SET_DOOR, { permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false } } } }],
      ] as const) {
        const seeded = await as('PUT', door, payload);
        expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
        await handEdit(type, name, row);
        await ql.insert('sys_metadata', { ...(await storedRow(type, name)), id: `draft_${type}`, state: 'draft' }, { context: { isSystem: true } });
        const published = await as('POST', `/meta/${type}/${name}/publish?package=${PAIR}`, {});
        expect(published.status, JSON.stringify(published.body)).toBe(422);
        expect(published.body?.code ?? published.body?.error?.code).toBe('INVALID_METADATA');
        expect((await storedRow(type, name)).metadata).toBe(row.bytes);
        await expectNamedUnreadable(type, name);
        const discarded = await as('DELETE', `/meta/${type}/${name}?package=${PAIR}&state=draft`);
        expect(discarded.status, JSON.stringify(discarded.body)).toBe(200);
      }
    });

    it(`permission_extension, ${row.label}: the Setup door replaces the row, and restores the app's default`, async () => {
      const tightened = { permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false } } }, confirmWidening: true };
      const appsOwn = { permissionSet: { objects: { [OBJECT]: DEAL } }, confirmWidening: true };
      for (const repair of [tightened, appsOwn]) {
        const seeded = await as('PUT', SET_DOOR, tightened);
        expect(seeded.status, JSON.stringify(seeded.body)).toBe(200);
        await handEdit('permission_extension', SET, row);
        await expectNamedUnreadable('permission_extension', SET);
        const repaired = await as('PUT', SET_DOOR, repair);
        expect(repaired.status, JSON.stringify(repaired.body)).toBe(200);
        const stored = await storedBody('permission_extension', SET);
        if (repair === tightened) expect(stored).toMatchObject({ extend: SET, objects: { [OBJECT]: { allowExport: false } } });
        else expect(stored).toBeUndefined();
      }
    });
  }
});
