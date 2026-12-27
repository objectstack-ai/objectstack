// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.3] The permission-set adjustment door answers OVER HTTP:
 * `PUT /api/v1/security/permission-sets/:name/adjustment`.
 *
 * The door's own suites (`domains/permission-set-adjustment*.test.ts`) drive
 * `HttpDispatcher` directly, so they never see the wire. The dispatcher's
 * `/security` arms are answered only where `dispatcher-plugin.ts` mounts them
 * (`registerSecurityActivationRoutes`); unmounted, the door answers
 * `404 ENDPOINT_NOT_FOUND`, as the object default visibility door did
 * (`object-default-visibility-door.http.pin.test.ts`). This file is the wire
 * reading.
 *
 * Composition: that file's plugin set (the one `@objectstack/verify`'s
 * `bootStack` uses), with an application that ships one object and two
 * permission sets. The administrator is the dev-admin seed; the member is a
 * signed-up user with no `manage_metadata`. Every answer is read off the HTTP
 * app: `status` and the nested ADR-0112 `error.code`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { createRestApiPlugin } from '@objectstack/rest';
import { AuthManager, AuthPlugin } from '@objectstack/plugin-auth';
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
const MEMBER = { email: 'pin-psa-member@example.com', password: 'pin-psa-member-123' };
const SECOND_MEMBER = { email: 'pin-psa-second@example.com', password: 'pin-psa-second-123' };
const OBJECT = 'pin_psa_deal';
const DEAL = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: false, allowExport: true };
/** A second set of the app, with an entry for the notes field. */
const SECOND_SET = 'pin_second';
const NOTES = `${OBJECT}.notes`;

const PIN_APP: any = {
  // A namespace, so the door can ensure the app's `.custom` pair (ADR-0146 D3).
  manifest: { id: 'com.pin.psa', name: 'Permission-set adjustment door pins', version: '1.0.0', namespace: 'pin' },
  objects: [{ name: OBJECT, label: 'Pin deal', fields: { title: { type: 'text', label: 'Title' }, notes: { type: 'text', label: 'Notes' } } }],
  permissions: [
    { name: SET, label: 'Pin seller', objects: { [OBJECT]: DEAL } },
    { name: SECOND_SET, label: 'Pin second', objects: { [OBJECT]: { allowRead: true } }, fields: { [NOTES]: { readable: false } } },
  ],
};

let kernel: any;
let httpServer: any;
let app: any;
let adminToken: string;
let memberToken: string;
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

async function signUpMember(who: { email: string; password: string }): Promise<string> {
  const auth: any = await kernel.getServiceAsync('auth');
  const ticket = auth.stageOperatorProvisioning(who.email);
  let res: Response;
  try {
    res = await req('/auth/sign-up/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: who.email, password: who.password, name: 'pin psa member', [AuthManager.OPERATOR_PROVISIONING_TICKET_FIELD]: ticket }),
    });
  } finally {
    auth.clearOperatorProvisioning(who.email);
  }
  if (!res.ok) throw new Error(`pin signUp failed: ${res.status} ${await res.text()}`);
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
  await kernel.use(new AuthPlugin({ secret: 'permission-set-adjustment-door-http-secret' }));
  await kernel.use(new SecurityPlugin(appSecurityPluginOptions(PIN_APP)));
  await kernel.use(new SharingServicePlugin());
  await kernel.use(createRestApiPlugin({}));
  await kernel.use(createDispatcherPlugin({}));
  await kernel.bootstrap();

  httpServer = await kernel.getServiceAsync('http-server');
  app = httpServer.getRawApp();
  adminToken = await signIn(ADMIN);
  memberToken = await signUpMember(MEMBER);
  await signUpMember(SECOND_MEMBER); // holds sets below; acts on no route here
}, BOOT_TIMEOUT);

/** The member with `email` holds `sets` in the administrator's organization, and acts there. */
async function holdInAdminOrg(email: string, sets: readonly string[]): Promise<void> {
  const sys = { context: { isSystem: true } } as any;
  const engine: any = await kernel.getServiceAsync('objectql');
  const admin = await engine.findOne('sys_user', { where: { email: ADMIN.email }, ...sys });
  const adminSessions = await engine.find('sys_session', { where: { user_id: admin.id }, ...sys });
  let org: string | undefined = adminSessions.map((x: any) => x.active_organization_id).find((o: unknown) => typeof o === 'string' && o !== '');
  if (!org) org = (await engine.find('sys_organization', { limit: 1, ...sys }))[0]?.id;
  if (!org) throw new Error('precondition: no organization to hold the set in');
  const member = await engine.findOne('sys_user', { where: { email }, ...sys });
  const membership = await engine.findOne('sys_member', { where: { organization_id: org, user_id: member.id }, ...sys });
  if (!membership) await engine.insert('sys_member', { organization_id: org, user_id: member.id, role: 'member' }, sys);
  for (const set of sets) {
    await engine.insert('sys_user_permission_set', { user_id: member.id, permission_set: set, organization_id: org }, sys);
  }
  for (const x of await engine.find('sys_session', { where: { user_id: member.id }, ...sys })) {
    await engine.update('sys_session', { active_organization_id: org }, { where: { id: x.id }, ...sys });
  }
}

afterAll(async () => {
  try { await httpServer?.close?.(); } catch { /* best-effort */ }
  try { await kernel?.shutdown?.(); } catch { /* best-effort */ }
  if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = prevNodeEnv;
}, 60_000);

describe('[ADR-0168 D3.3] the permission-set adjustment door over HTTP', () => {
  it('a dry run answers the composed set and writes nothing (200)', async () => {
    const res = await as(adminToken, 'PUT', `${DOOR}?dryRun=true`, { permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false } } } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body?.data).toMatchObject({ permissionSet: SET, dryRun: true, outcome: 'saved', widened: [] });
    expect(res.body?.data?.composed?.objects?.[OBJECT]?.allowExport).toBe(false);
  });

  it('a narrowing saves (200); restoring it without confirmWidening is refused 400 VALIDATION_FAILED; confirmed, the row is deleted (200)', async () => {
    const save = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false } } }, note: 'pin: no export' });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    expect(save.body?.data).toMatchObject({ outcome: 'saved', extension: { extend: SET, objects: { [OBJECT]: { allowExport: false } } } });

    const unconfirmed = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: DEAL } } });
    expect(unconfirmed.status, JSON.stringify(unconfirmed.body)).toBe(400);
    expect(unconfirmed.body?.error?.code).toBe('VALIDATION_FAILED');
    expect(JSON.stringify(unconfirmed.body?.error)).toContain('confirmWidening');

    const restored = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: DEAL } }, confirmWidening: true });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body?.data).toMatchObject({ outcome: 'deleted', extension: null });
  });

  it('[#42847] a grant on an object nothing defines is refused 422 INVALID_METADATA, dry run and save alike, and stores nothing', async () => {
    const permissionSet = { objects: { [OBJECT]: DEAL, pin_nope: { allowRead: true } } };
    for (const query of ['?dryRun=true', '']) {
      const res = await as(adminToken, 'PUT', `${DOOR}${query}`, { permissionSet, confirmWidening: true });
      expect(res.status, JSON.stringify(res.body)).toBe(422);
      expect(res.body?.error?.code).toBe('INVALID_METADATA');
      expect(res.body?.error?.message).toContain("grants on object 'pin_nope' which is not defined in objects");
    }
    const kept = await as(adminToken, 'PUT', `${DOOR}?dryRun=true`, { permissionSet: { objects: { [OBJECT]: DEAL } } });
    expect(kept.body?.data).toMatchObject({ outcome: 'unchanged', extension: null });
  });

  it('a signed-in caller without manage_metadata is refused 403 PERMISSION_DENIED', async () => {
    const res = await as(memberToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: { ...DEAL, allowExport: false } } } });
    expect(res.status, JSON.stringify(res.body)).toBe(403);
    expect(res.body?.error?.code).toBe('PERMISSION_DENIED');
  });
});

describe('[ADR-0168 D3.3] a field the set does not name follows its object, over HTTP, for a holder', () => {
  const FIELD = `${OBJECT}.title`;
  let recordId: string;

  /** The member's update of the record's title, as the member. */
  const retitle = (title: string) => as(memberToken, 'PATCH', `/data/${OBJECT}/${recordId}`, { title });

  beforeAll(async () => {
    await holdInAdminOrg(MEMBER.email, [SET]);
    const created = await as(memberToken, 'POST', `/data/${OBJECT}`, { title: 'first' });
    if (created.status !== 200 && created.status !== 201) throw new Error(`precondition: the holder cannot create a record: ${created.status} ${JSON.stringify(created.body)}`);
    recordId = created.body?.data?.id ?? created.body?.id ?? created.body?.data?._id;
    if (!recordId) throw new Error(`precondition: no record id in ${JSON.stringify(created.body)}`);
  }, BOOT_TIMEOUT);

  it('read-only on an editable object: a first entry, confirmed, saved, the holder\'s write refused; again: unchanged; the cell deleted: confirmed, the holder writes again', async () => {
    const before = await retitle('before the lock');
    expect(before.status, JSON.stringify(before.body)).toBe(200);

    const readOnly = { objects: { [OBJECT]: DEAL }, fields: { [FIELD]: { readable: true, editable: false } } };
    // A first entry for an undeclared field that votes read asks to confirm; nothing is saved.
    const ask = await as(adminToken, 'PUT', DOOR, { permissionSet: readOnly, note: 'pin: title is read-only' });
    expect(ask.status, JSON.stringify(ask.body)).toBe(400);
    expect(ask.body?.error?.code).toBe('VALIDATION_FAILED');
    expect(ask.body?.error?.details?.widened).toEqual([expect.objectContaining({ kind: 'field', target: FIELD, cell: 'readable', to: true })]);
    expect((await retitle('not locked yet')).status).toBe(200);

    const save = await as(adminToken, 'PUT', DOOR, { permissionSet: readOnly, confirmWidening: true, note: 'pin: title is read-only' });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    expect(save.body?.data).toMatchObject({
      outcome: 'saved',
      widened: [expect.objectContaining({ kind: 'field', target: FIELD, cell: 'readable', to: true })],
      extension: { extend: SET, fields: { [FIELD]: { editable: false } } },
    });

    const locked = await retitle('after the lock');
    expect(locked.status, JSON.stringify(locked.body)).toBe(403);
    // The data write's refusal, as `/data` serves it: the code beside the sentence.
    expect(locked.body?.code, JSON.stringify(locked.body)).toBe('PERMISSION_DENIED');
    expect(String(locked.body?.error)).toContain('[title]');

    const again = await as(adminToken, 'PUT', DOOR, { permissionSet: readOnly, note: 'pin: saved twice' });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body?.data).toMatchObject({ outcome: 'unchanged', widened: [] });
    expect((await retitle('still locked')).status).toBe(403);

    const unconfirmed = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: DEAL } } });
    expect(unconfirmed.status, JSON.stringify(unconfirmed.body)).toBe(400);
    expect(unconfirmed.body?.error?.code).toBe('VALIDATION_FAILED');
    expect(unconfirmed.body?.error?.details?.widened).toEqual([expect.objectContaining({ kind: 'field', target: FIELD, cell: 'editable', from: false })]);

    const restored = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: DEAL } }, confirmWidening: true, note: 'pin: title editable again' });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body?.data).toMatchObject({ outcome: 'deleted', extension: null });

    const after = await retitle('after the restore');
    expect(after.status, JSON.stringify(after.body)).toBe(200);
  });
});

describe('[ADR-0168 D3.3] a first entry for an undeclared field that votes read needs confirmation, over HTTP', () => {
  beforeAll(async () => {
    await holdInAdminOrg(SECOND_MEMBER.email, [SET, SECOND_SET]);
  }, BOOT_TIMEOUT);

  const readOnlyNotes = { objects: { [OBJECT]: DEAL }, fields: { [NOTES]: { readable: true, editable: false } } };
  const readableNotes = expect.objectContaining({ kind: 'field', target: NOTES, cell: 'readable', to: true });

  it('first entry for an undeclared field asks to confirm: refused 400 VALIDATION_FAILED naming confirmWidening; confirmed, saved with the readable cell named', async () => {
    const unconfirmed = await as(adminToken, 'PUT', DOOR, { permissionSet: readOnlyNotes, note: 'pin: notes read-only' });
    expect(unconfirmed.status, JSON.stringify(unconfirmed.body)).toBe(400);
    expect(unconfirmed.body?.error?.code).toBe('VALIDATION_FAILED');
    expect(unconfirmed.body?.error?.details?.fields).toEqual([expect.objectContaining({ field: 'confirmWidening', code: 'required' })]);
    expect(unconfirmed.body?.error?.details?.widened).toEqual([readableNotes]);
    expect(String(unconfirmed.body?.error?.message)).toContain(`${NOTES}.readable`);

    // The dry run answers the same widening and the confirmation it needs.
    const dry = await as(adminToken, 'PUT', `${DOOR}?dryRun=true`, { permissionSet: readOnlyNotes });
    expect(dry.status, JSON.stringify(dry.body)).toBe(200);
    expect(dry.body?.data).toMatchObject({ dryRun: true, outcome: 'saved', confirmationRequired: true, widened: [readableNotes] });

    const confirmed = await as(adminToken, 'PUT', DOOR, { permissionSet: readOnlyNotes, confirmWidening: true, note: 'pin: notes read-only' });
    expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
    expect(confirmed.body?.data).toMatchObject({
      outcome: 'saved', confirmationRequired: false, widened: [readableNotes],
      extension: { extend: SET, fields: { [NOTES]: { editable: false } } },
    });

    // Saved again: the entry is no first entry, nothing to confirm.
    const again = await as(adminToken, 'PUT', DOOR, { permissionSet: readOnlyNotes });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body?.data).toMatchObject({ outcome: 'unchanged', widened: [] });

    // Restored, as every other widening: confirmed, the row is deleted.
    const restored = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: DEAL } }, confirmWidening: true, note: 'pin: notes restored' });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body?.data).toMatchObject({ outcome: 'deleted', extension: null });
  });

  it('a first entry that spells readable: false needs no confirmation (control)', async () => {
    const hidden = { objects: { [OBJECT]: DEAL }, fields: { [NOTES]: { readable: false, editable: false } } };
    const save = await as(adminToken, 'PUT', DOOR, { permissionSet: hidden, note: 'pin: notes hidden' });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    expect(save.body?.data).toMatchObject({ outcome: 'saved', widened: [], confirmationRequired: false });
    const restored = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: DEAL } }, confirmWidening: true });
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);
    expect(restored.body?.data).toMatchObject({ outcome: 'deleted', extension: null });
  });
});

describe('[ADR-0168 D2] a stored cell stays the customer\'s through other saves and app versions, over HTTP, for a holder', () => {
  /** The app registered again as `version`, its set's create cell at `allowCreate`. */
  const ship = async (version: string, allowCreate: boolean) => {
    const engine: any = await kernel.getServiceAsync('objectql');
    const manifest = structuredClone(engine.registry.getPackage(PIN_APP.manifest.id).manifest);
    manifest.version = version;
    manifest.permissions.find((p: any) => p.name === SET).objects[OBJECT].allowCreate = allowCreate;
    engine.registerApp(manifest);
  };
  const create = (title: string) => as(memberToken, 'POST', `/data/${OBJECT}`, { title });

  it('create taken away, another cell saved under the next version: the holder is refused under every later version', async () => {
    expect([200, 201]).toContain((await create('before')).status);
    const noCreate = { ...DEAL, allowCreate: false };
    const saved = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: noCreate } }, note: 'pin: no create' });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await create('taken away')).status).toBe(403);

    await ship('1.1.0', false);
    const other = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: { ...noCreate, allowExport: false } } }, note: 'pin: no export' });
    expect(other.status, JSON.stringify(other.body)).toBe(200);
    expect(other.body?.data?.extension?.objects).toEqual({ [OBJECT]: { allowCreate: false, allowExport: false } });

    await ship('1.2.0', true);
    const refused = await create('a later version');
    expect(refused.status, JSON.stringify(refused.body)).toBe(403);
    expect(refused.body?.code, JSON.stringify(refused.body)).toBe('PERMISSION_DENIED');

    // Restored, the holder follows the app again (control).
    const restored = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: DEAL } }, confirmWidening: true });
    expect(restored.body?.data, JSON.stringify(restored.body)).toMatchObject({ outcome: 'deleted', extension: null });
    expect([200, 201]).toContain((await create('restored')).status);
  });

  it('an entry the app no longer carries: another save and its preview keep it, and dropping it asks to confirm', async () => {
    const closed = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: { ...DEAL, allowCreate: false } } }, note: 'pin: no create' });
    expect(closed.status, JSON.stringify(closed.body)).toBe(200);
    // The next version answers the object with its '*' entry.
    const engine: any = await kernel.getServiceAsync('objectql');
    const manifest = structuredClone(engine.registry.getPackage(PIN_APP.manifest.id).manifest);
    manifest.version = '1.3.0';
    manifest.permissions.find((p: any) => p.name === SET).objects = { '*': DEAL };
    engine.registerApp(manifest);
    expect((await create('after the entry went')).status).toBe(403);

    const inForce = { '*': DEAL, [OBJECT]: { allowCreate: false } };
    const edited = { objects: { ...inForce, '*': { ...DEAL, allowExport: false } } };
    const preview = await as(adminToken, 'POST', '/security/access-impact', { permissionSet: { name: SET, content: edited } });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body.data.people.flatMap((p: any) => p.gained?.objects ?? [])).toEqual([]);
    const dry = await as(adminToken, 'PUT', `${DOOR}?dryRun=true`, { permissionSet: edited });
    expect(dry.body?.data, JSON.stringify(dry.body)).toMatchObject({ widened: [], extension: { objects: { [OBJECT]: { allowCreate: false } } } });

    // 「保持」 changes nothing, so it asks nothing.
    const kept = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: inForce }, acknowledge: true });
    expect(kept.body?.data, JSON.stringify(kept.body)).toMatchObject({ outcome: 'saved', widened: [], composed: { objects: { [OBJECT]: { allowCreate: false } } } });

    // Sent as in force, the entry stays; left out, the holders gain what '*' gives.
    // The first send spells what '*' gives now; the same request again changes nothing.
    for (const outcome of ['saved', 'unchanged']) {
      const same = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: inForce } });
      expect(same.body?.data, JSON.stringify(same.body)).toMatchObject({ outcome, widened: [] });
    }
    const without = { objects: { '*': DEAL } };
    const dropped = await as(adminToken, 'PUT', DOOR, { permissionSet: without });
    expect(dropped.status, JSON.stringify(dropped.body)).toBe(400);
    expect(JSON.stringify(dropped.body)).toContain('confirmWidening');
    expect((await create('still closed')).status).toBe(403);
    const confirmed = await as(adminToken, 'PUT', DOOR, { permissionSet: without, confirmWidening: true });
    expect(confirmed.body?.data, JSON.stringify(confirmed.body)).toMatchObject({ outcome: 'deleted' });

    // The entry added closed over '*': stored, with nothing to confirm, and the holder is refused.
    expect([200, 201]).toContain((await create('answered by the wildcard')).status);
    const added = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { '*': DEAL, [OBJECT]: {} } } });
    expect(added.body?.data, JSON.stringify(added.body)).toMatchObject({ outcome: 'saved', widened: [] });
    expect((await create('closed again')).status).toBe(403);
  });
});

describe('[ADR-0168] the access-impact preview reads the entries the save keeps, over HTTP', () => {
  it('a kept field entry still votes for a holder of a second set that hides the field: no loss is reported', async () => {
    const engine: any = await kernel.getServiceAsync('objectql');
    const ship = (version: string, objects: unknown) => {
      const manifest = structuredClone(engine.registry.getPackage(PIN_APP.manifest.id).manifest);
      manifest.version = version;
      manifest.permissions.find((p: any) => p.name === SET).objects = objects;
      engine.registerApp(manifest);
    };
    ship('1.4.0', { [OBJECT]: DEAL });
    const notes = { [NOTES]: { readable: true, editable: false } };
    const saved = await as(adminToken, 'PUT', DOOR, { permissionSet: { objects: { [OBJECT]: DEAL }, fields: notes }, confirmWidening: true });
    expect(saved.body?.data?.extension?.fields, JSON.stringify(saved.body)).toEqual({ [NOTES]: { editable: false } });

    // The next version gives no edit on the object: the stored cell equals its reading.
    const noEdit = { ...DEAL, allowEdit: false };
    ship('1.5.0', { [OBJECT]: noEdit });
    const edited = { objects: { [OBJECT]: { ...noEdit, allowExport: false } }, fields: notes };
    const dry = await as(adminToken, 'PUT', `${DOOR}?dryRun=true`, { permissionSet: edited });
    expect(dry.body?.data?.extension, JSON.stringify(dry.body)).toMatchObject({ objects: { [OBJECT]: { allowExport: false } }, fields: { [NOTES]: { editable: false } } });

    const preview = await as(adminToken, 'POST', '/security/access-impact', { permissionSet: { name: SET, content: edited } });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const lost = preview.body.data.people.map((p: any) => p.lost);
    expect(lost.flatMap((l: any) => l?.objects ?? [])).toContainEqual({ object: OBJECT, cells: ['allowExport'] });
    expect(lost.flatMap((l: any) => l?.fields ?? [])).toEqual([]);
  });
});
