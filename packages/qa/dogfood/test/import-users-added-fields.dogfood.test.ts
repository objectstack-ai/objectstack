// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42798] An administrator's bulk user import saves the fields an installed
 * code package adds to Users, under the standard permissions, over HTTP, and
 * names every column it did not take.
 *
 * One boot, one package, in the order an administrator lives it: import before
 * the install, install, import, accept the package's lock, uninstall. The steps
 * depend on the ones before them, so they are one ordered suite. Every refusal
 * is asserted by its code in the answer and by the stored row.
 *
 * The import route answers 501 unless better-auth's `admin` plugin is on;
 * `OS_SCIM_ENABLED` is the env knob that reaches it.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { SecurityPlugin } from '@objectstack/plugin-security';
import { PROTOCOL_MAJOR } from '@objectstack/spec/kernel';
import type { VerifyStack } from '@objectstack/verify';
import { bootShowcase } from './showcase-boot.js';

const SYS = { isSystem: true } as const;
const INSTALL = '/marketplace/install-local';
const IMPORT = '/auth/admin/import-users';
const APP = 'com.acme.people';

const MANIFEST = {
  id: APP,
  namespace: 'acme',
  name: 'Acme people',
  version: '1.0.0',
  type: 'app',
  engines: { protocol: `^${PROTOCOL_MAJOR}` },
  objectExtensions: [{
    extend: 'sys_user',
    fields: {
      acme_badge: { type: 'text', label: 'Badge' },
      acme_age: { type: 'number', label: 'Age' },
      acme_code: { type: 'text', label: 'Code', unique: true },
      acme_ro: { type: 'text', label: 'Read only', readonly: true },
      acme_lock: { type: 'text', label: 'Lock' },
      business_unit: { type: 'text', label: 'Cost centre' },
    },
  }],
  permissions: [
    {
      name: 'acme_everyone',
      label: 'Acme everyone',
      isDefault: true,
      objects: {},
      fields: { 'sys_user.acme_lock': { readable: true, editable: false } },
    },
    { name: 'acme_hr', label: 'Acme HR', objects: {}, fields: { 'sys_user.acme_lock': { readable: true, editable: true } } },
  ],
};

let stack: VerifyStack;
let ql: any;
let dir: string;
let admin: string;
let member: string;
let priorScim: string | undefined;

const mail = (name: string) => `${name}@import-fields.test`;
const user = (name: string) => ql.findOne('sys_user', { where: { email: mail(name) }, context: SYS });
const call = async (token: string, method: string, path: string, body?: unknown) => {
  const res = await stack.apiAs(token, method, path, body);
  return { status: res.status, body: (await res.json().catch(() => null)) as any };
};
const importUsers = async (body: Record<string, unknown>) => {
  const res = await call(admin, 'POST', IMPORT, { passwordPolicy: 'none', format: 'json', ...body });
  expect(res.status).toBe(200);
  return res.body.data as { summary: any; rows: any[] };
};
const refused = (field: string, code: string) => ({
  ok: true,
  addedFields: expect.arrayContaining([{ field, outcome: 'refused', code }]),
  error: expect.stringContaining(`${field} (${code})`),
});

beforeAll(async () => {
  priorScim = process.env.OS_SCIM_ENABLED;
  process.env.OS_SCIM_ENABLED = 'true';
  dir = mkdtempSync(join(tmpdir(), 'import-users-added-fields-'));
  stack = await bootShowcase({
    security: new SecurityPlugin(),
    extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir })],
  });
  ql = await stack.kernel.getServiceAsync('objectql');
  admin = await stack.signIn();
  member = await stack.signUp(mail('member'), 'Member!Pass123', 'member');
}, 300_000);

afterAll(async () => {
  await stack?.stop?.();
  rmSync(dir, { recursive: true, force: true });
  if (priorScim === undefined) delete process.env.OS_SCIM_ENABLED;
  else process.env.OS_SCIM_ENABLED = priorScim;
});

describe('#42798: a bulk user import and the fields a package adds', () => {
  it('before the install the column is unknown: the users land and the answer names it', async () => {
    const { summary, rows } = await importUsers({ rows: [{ email: mail('old1'), acme_badge: 'x' }, { email: mail('old2') }] });
    expect(rows.map((r) => r.action)).toEqual(['created', 'created']);
    expect(summary).toMatchObject({ addedFields: { saved: 0, refused: 0 }, ignoredColumns: [{ column: 'acme_badge', rows: 1 }] });
  });

  it('the served user object has no writable platform field the import screen does not know', async () => {
    // The Console offers every writable served field as a package's, except the
    // platform's own, which it names: `name` it offers itself, and the others are
    // `PROFILE_FIELDS_NOT_OFFERED` in `ui/packages/app-shell/src/views/IdentityImportPanels.tsx`.
    // A field added here has to be named there too.
    const { body } = await call(admin, 'GET', '/meta/object/sys_user');
    const writable = Object.entries<any>(body.item.fields).filter(([, field]) => !field.readonly).map(([name]) => name);
    // The showcase itself adds one writable field to Users.
    expect(writable.sort()).toEqual(['image', 'locale', 'name', 'showcase_employee_number']);
  });

  it('three new and two existing people all get the value, and the unknown column is named', async () => {
    expect((await call(admin, 'POST', INSTALL, { manifest: MANIFEST })).status).toBe(200);
    const names = ['new1', 'new2', 'new3', 'old1', 'old2'];
    const rows = names.map((n, i) => ({ email: mail(n), name: `Name ${n}`, acme_badge: `B-${n}`, acme_age: String(30 + i), bogus: 'x' }));

    const dry = await importUsers({ mode: 'upsert', dryRun: true, rows });
    expect(dry.summary).toMatchObject({
      created: 3, updated: 2, errors: 0, addedFields: { saved: 0, refused: 0 }, ignoredColumns: [{ column: 'bogus', rows: 5 }],
    });
    expect(await user('new1')).toBeNull();
    expect((await user('old1')).acme_badge ?? null).toBeNull();

    // The Console posts a CSV file as CSV text.
    const columns = Object.keys(rows[0]!) as Array<keyof (typeof rows)[number]>;
    const csv = [columns.join(','), ...rows.map((r) => columns.map((c) => r[c]).join(','))].join('\r\n');
    const real = await importUsers({ mode: 'upsert', format: 'csv', csv });
    expect(real.summary).toMatchObject({
      created: 3, updated: 2, errors: 0, addedFields: { saved: 10, refused: 0 }, ignoredColumns: [{ column: 'bogus', rows: 5 }],
    });
    for (const [i, n] of names.entries()) {
      expect(await user(n)).toMatchObject({ name: `Name ${n}`, acme_badge: `B-${n}`, acme_age: 30 + i });
    }
  }, 60_000);

  it('a platform column outside the list is not written, on a new or an existing user, and is named', async () => {
    const before = await user('old1');
    const platform = { banned: true, ban_reason: 'x', email_verified: true, must_change_password: true, principal_kind: 'agent' };
    const { summary, rows } = await importUsers({
      mode: 'upsert', rows: ['old1', 'plat'].map((n) => ({ email: mail(n), ...platform })),
    });
    expect(rows.map((r) => r.action)).toEqual(['updated', 'created']);
    expect(rows.some((r) => 'addedFields' in r)).toBe(false);
    expect(summary.ignoredColumns).toEqual(Object.keys(platform).map((column) => ({ column, rows: 2 })));
    const control = await user('new1');
    const [existing, created] = [await user('old1'), await user('plat')];
    for (const column of [...Object.keys(platform), 'email', 'role']) {
      expect(existing[column], column).toEqual(before[column]);
      if (column !== 'email') expect(created[column], column).toEqual(control[column]);
    }
  });

  it('a platform column stays unwritten when an extension declares it again as writable', async () => {
    const again = 'com.acme.again';
    const text = (label: string) => ({ type: 'text', label, readonly: false });
    ql.registry.registerObject(
      { name: 'sys_user', fields: { ban_reason: text('Ban reason'), owner_id: text('Owner'), again_extra: text('Extra') } }, again, undefined, 'extend', 300,
    );
    try {
      expect(ql.registry.getPackagedObjectBase('sys_user').fields).toHaveProperty('again_extra');
      const { summary } = await importUsers({ mode: 'upsert', rows: [{ email: mail('old1'), ban_reason: 'x', owner_id: 'x' }] });
      expect(summary).toMatchObject({
        addedFields: { saved: 0, refused: 0 }, ignoredColumns: [{ column: 'ban_reason', rows: 1 }, { column: 'owner_id', rows: 1 }],
      });
      expect((await user('old1')).ban_reason ?? null).toBeNull();
    } finally {
      ql.registry.unregisterObjectsByPackage(again);
    }
  });

  it('[#44451] a field an administrator adds in the interface is saved like a package\'s', async () => {
    const org = 'com.objectstack.organization-customization';
    expect((await call(admin, 'POST', '/packages/ensure-organization-customization', {})).status).toBe(201);
    const extension = { extend: 'sys_user', fields: { number__c: { type: 'text', label: 'Employee number' }, level__c: { type: 'number', label: 'Level' } } };
    expect((await call(admin, 'PUT', `/meta/object_extension/sys_user?package=${org}`, extension)).status).toBe(200);
    const { summary } = await importUsers({
      mode: 'upsert', rows: ['old1', 'iface'].map((n) => ({ email: mail(n), number__c: `E-${n}`, level__c: '3', acme_badge: 'both' })),
    });
    expect(summary).toMatchObject({ created: 1, updated: 1, errors: 0, addedFields: { saved: 6, refused: 0 } });
    expect(summary.ignoredColumns ?? []).toEqual([]);
    for (const n of ['old1', 'iface']) expect(await user(n)).toMatchObject({ number__c: `E-${n}`, level__c: 3, acme_badge: 'both' });
  });

  it('a stored extension\'s field in any package but the organization\'s is not written, and is named', async () => {
    const custom = `${APP}.custom`;
    ql.registry.registerObject(
      { name: 'sys_user', _provenance: 'org', fields: { zz_stored: { type: 'text', label: 'Stored' } } }, custom, undefined, 'extend', 400,
    );
    try {
      const { summary } = await importUsers({ rows: [{ email: mail('stored'), zz_stored: 'x', acme_badge: 'S' }] });
      expect(summary).toMatchObject({ created: 1, addedFields: { saved: 1, refused: 0 }, ignoredColumns: [{ column: 'zz_stored', rows: 1 }] });
      expect((await user('stored')).acme_badge).toBe('S');
    } finally {
      ql.registry.unregisterObjectsByPackage(custom);
    }
  });

  it('a read-only added field is refused and named; the field beside it is saved', async () => {
    const { rows, summary } = await importUsers({ rows: [{ email: mail('ro'), acme_ro: 'x', acme_badge: 'kept' }] });
    expect(rows[0]).toMatchObject({ action: 'created', ...refused('acme_ro', 'PERMISSION_DENIED') });
    expect(summary).toMatchObject({ created: 1, errors: 0, addedFields: { saved: 1, refused: 1 } });
    const row = await user('ro');
    expect([row.acme_ro ?? null, row.acme_badge]).toEqual([null, 'kept']);
  });

  it('a value another user holds in a unique field is refused and named; the user still lands', async () => {
    const { rows } = await importUsers({ rows: [{ email: mail('uni1'), acme_code: 'U' }, { email: mail('uni2'), acme_code: 'U' }] });
    expect(rows[0]).toMatchObject({ ok: true, addedFields: [{ field: 'acme_code', outcome: 'saved' }] });
    expect(rows[1]).toMatchObject({ action: 'created', ...refused('acme_code', 'DUPLICATE_RECORD') });
    expect((await user('uni2')).acme_code ?? null).toBeNull();
  });

  it('a value of the wrong type fails its row before the account exists, on the dry run too', async () => {
    for (const dryRun of [true, false]) {
      const { rows } = await importUsers({ dryRun, rows: [{ email: mail('typed'), acme_age: 'abc' }] });
      expect(rows[0]).toMatchObject({ ok: false, action: 'failed', field: 'acme_age', code: 'invalid_number' });
      expect(await user('typed')).toBeNull();
    }
  });

  it('a field the importer may not edit is refused and named, and saved once a set lets them', async () => {
    const list = await call(admin, 'GET', '/security/suggested-bindings');
    const lock = list.body.data.suggestions.find((s: any) => s.permission_set_name === 'acme_everyone');
    expect((await call(admin, 'POST', `/security/suggested-bindings/${lock.id}/confirm`)).status).toBe(200);

    const locked = await importUsers({
      mode: 'upsert', rows: [{ email: mail('lock'), acme_lock: 'L', acme_badge: 'B' }, { email: mail('old2'), acme_lock: 'L' }],
    });
    expect(locked.rows[0]).toMatchObject({ action: 'created', ...refused('acme_lock', 'PERMISSION_DENIED') });
    expect(locked.rows[1]).toMatchObject({ action: 'updated', ...refused('acme_lock', 'PERMISSION_DENIED') });
    expect(locked.summary.addedFields).toEqual({ saved: 1, refused: 2 });
    const row = await user('lock');
    expect([row.acme_lock ?? null, row.acme_badge]).toEqual([null, 'B']);
    expect((await user('old2')).acme_lock ?? null).toBeNull();

    const me = String((await call(admin, 'GET', '/auth/get-session')).body.user.id);
    const granted = await call(admin, 'POST', '/data/sys_user_permission_set', {
      user_id: me, permission_set: 'acme_hr', valid_until: new Date(Date.now() + 86_400_000).toISOString(), reason: 'test',
    });
    expect(granted.status).toBe(201);
    const open = await importUsers({ mode: 'upsert', rows: [{ email: mail('lock'), acme_lock: 'L' }] });
    expect(open.rows[0].addedFields).toEqual([{ field: 'acme_lock', outcome: 'saved' }]);
    expect((await user('lock')).acme_lock).toBe('L');
  });

  it('a package field named business_unit keeps the column: it is saved, and places nobody in a unit (#44077)', async () => {
    const unit = await call(admin, 'POST', '/data/sys_business_unit', { name: 'Headquarters', code: 'HQ' });
    expect(unit.status).toBe(201);
    const { rows, summary } = await importUsers({ rows: [{ email: mail('centre'), business_unit: 'HQ' }] });
    expect(rows[0]).toMatchObject({ action: 'created', addedFields: [{ field: 'business_unit', outcome: 'saved' }] });
    expect(rows[0]).not.toHaveProperty('businessUnit');
    expect(summary).toMatchObject({ ignoredColumns: [], businessUnits: { assigned: 0, unresolved: 0, refused: 0 } });
    const row = await user('centre');
    expect(row.business_unit).toBe('HQ');
    expect(await ql.find('sys_business_unit_member', { where: { user_id: row.id }, context: SYS })).toEqual([]);
  });

  it('a person who is no administrator, and a caller who is not signed in, are refused and nothing is written', async () => {
    const rows = [{ email: mail('intruder'), acme_badge: 'x' }, { email: mail('new1'), acme_badge: 'x' }];
    expect(await call(member, 'POST', IMPORT, { mode: 'upsert', passwordPolicy: 'none', rows }))
      .toMatchObject({ status: 403, body: { error: { code: 'PERMISSION_DENIED' } } });
    const anonymous = await stack.api(IMPORT, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'upsert', passwordPolicy: 'none', rows }),
    });
    expect(anonymous.status).toBe(401);
    expect(await user('intruder')).toBeNull();
    expect((await user('new1')).acme_badge).toBe('B-new1');
  });

  it('after the uninstall the column is unknown again, and is named', async () => {
    expect((await call(admin, 'DELETE', `${INSTALL}/${APP}`)).status).toBe(200);
    const { summary } = await importUsers({ mode: 'upsert', rows: [{ email: mail('new1'), acme_badge: 'late' }] });
    expect(summary).toMatchObject({ updated: 1, addedFields: { saved: 0, refused: 0 }, ignoredColumns: [{ column: 'acme_badge', rows: 1 }] });
    // And business_unit names a department again.
    const { rows } = await importUsers({ mode: 'upsert', rows: [{ email: mail('centre'), business_unit: 'HQ' }] });
    expect(rows[0]).toMatchObject({ action: 'updated', businessUnit: { businessUnit: 'HQ', outcome: 'assigned' } });
  }, 60_000);
});
