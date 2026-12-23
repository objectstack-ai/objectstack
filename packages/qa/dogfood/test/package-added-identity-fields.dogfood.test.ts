// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42790, ADR-0092 D2 Amendment] The fields an installed code package adds to
 * Users and Organizations are saved under the standard permissions, over HTTP.
 *
 * One boot, one package, in the order an administrator lives it: install, edit,
 * accept the package's permission sets, uninstall. The steps depend on the ones
 * before them, so they are one ordered suite. Every refusal is asserted by
 * status and code, and by the stored row.
 *
 * The package's set `acme_everyone` locks `acme_lock` for everyone, and
 * `acme_hr` keeps it. Both are only suggested until an administrator accepts
 * them, so on install day the lock is not in force.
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
const ROUTE = '/marketplace/install-local';
const APP = 'com.acme.people';
const DAY = 86_400_000;

const MANIFEST = {
  id: APP,
  namespace: 'acme',
  name: 'Acme people',
  version: '1.0.0',
  type: 'app',
  engines: { protocol: `^${PROTOCOL_MAJOR}` },
  objectExtensions: [
    {
      extend: 'sys_user',
      fields: {
        acme_badge: { type: 'text', label: 'Badge' },
        acme_lock: { type: 'text', label: 'Lock' },
        acme_ro: { type: 'text', label: 'Read only', readonly: true },
      },
    },
    { extend: 'sys_organization', fields: { acme_code: { type: 'text', label: 'Code' } } },
  ],
  permissions: [
    {
      name: 'acme_everyone',
      label: 'Acme everyone',
      isDefault: true,
      objects: {},
      fields: { 'sys_user.acme_lock': { readable: true, editable: false } },
    },
    {
      name: 'acme_hr',
      label: 'Acme HR',
      objects: {},
      fields: { 'sys_user.acme_lock': { readable: true, editable: true } },
    },
  ],
};

/** The owner columns each table opens; every other owner column stays refused. */
const OPEN: Record<string, readonly string[]> = {
  sys_user: ['name', 'image', 'locale'],
  sys_organization: ['timezone', 'parent_organization_id', 'sort_order'],
};
/** The row's address and the stamps the write path itself puts in every update. */
const NOT_A_FIELD_WRITE = ['id', 'updated_at', 'updated_by'];
/** ADR-0151 D1: fixed when the row is created; their own guard refuses a write of them. */
const SERVICE_ACCOUNT_COLUMNS = ['principal_kind', 'accountable_user_id'];

type Who = 'admin' | 'alice' | 'bob' | 'ext';
interface Answer { status: number; code?: string; message: string; dropped: Array<{ fields: string[]; reason: string }>; body: any }

let stack: VerifyStack;
let ql: any;
let dir: string;
let org: string;
const tok = {} as Record<Who, string>;
const uid = {} as Record<Who, string>;

async function call(who: Who, method: string, path: string, body?: unknown): Promise<Answer> {
  const res = await stack.apiAs(tok[who], method, path, body);
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = { error: text }; }
  const error = typeof json?.error === 'object' && json.error ? json.error : { code: json?.code, message: json?.error };
  return {
    status: res.status,
    code: error.code,
    message: String(error.message ?? ''),
    dropped: json?.droppedFields ?? json?.data?.droppedFields ?? [],
    body: json,
  };
}
const patchUser = (who: Who, target: Who, data: Record<string, unknown>) =>
  call(who, 'PATCH', `/data/sys_user/${uid[target]}`, data);
const patchOrg = (who: Who, data: Record<string, unknown>) => call(who, 'PATCH', `/data/sys_organization/${org}`, data);
const stored = async (object: string, id: string, field: string) =>
  (await ql.findOne(object, { where: { id }, context: SYS }))?.[field] ?? null;
const readUser = async (who: Who, target: Who, field: string) => {
  const { body } = await call(who, 'GET', `/data/sys_user/${uid[target]}`);
  return (body?.record ?? body?.data?.record ?? body?.data)?.[field] ?? null;
};
const GUARD = { status: 403, code: 'PERMISSION_DENIED' };
const guardRefusal = (field: string) => ({
  ...GUARD,
  message: expect.stringContaining(`None of the submitted fields (${field}) are editable`),
});
/** The permission layer's refusal, which runs before the guard and names the field. */
const permissionRefusal = (field: string) => ({
  ...GUARD,
  message: expect.stringMatching(new RegExp(`Field write denied.*${field}`)),
});
const ownerColumns = (object: string): string[] =>
  Object.keys(ql.registry.getPackagedObjectOwner(object).definition.fields)
    .filter((field) => !OPEN[object]!.includes(field) && !NOT_A_FIELD_WRITE.includes(field));
const accept = async (set: string) => {
  const list = await call('admin', 'GET', '/security/suggested-bindings');
  const row = list.body.data.suggestions.find((s: any) => s.permission_set_name === set);
  expect(row, `no suggested binding for ${set}`).toBeDefined();
  expect((await call('admin', 'POST', `/security/suggested-bindings/${row.id}/confirm`)).status).toBe(200);
};
const grant = async (who: Who, set: string) => {
  const res = await call('admin', 'POST', '/data/sys_user_permission_set', {
    user_id: uid[who], permission_set: set, valid_until: new Date(Date.now() + DAY).toISOString(), reason: 'test',
  });
  expect(res.status).toBe(201);
};

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'package-added-identity-fields-'));
  stack = await bootShowcase({
    security: new SecurityPlugin(),
    extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: dir })],
  });
  ql = await stack.kernel.getServiceAsync('objectql');
  tok.admin = await stack.signIn();
  uid.admin = String((await call('admin', 'GET', '/auth/get-session')).body.user.id);
  for (const who of ['alice', 'bob', 'ext'] as const) {
    const email = `${who}@package-fields.test`;
    tok[who] = await stack.signUp(email, 'Member!Pass123', who);
    uid[who] = String((await ql.findOne('sys_user', { where: { email }, context: SYS })).id);
  }
  const member = await ql.findOne('sys_member', { where: { user_id: uid.ext }, context: SYS });
  org = String(member.organization_id);
  await ql.update('sys_member', { id: member.id, role: 'external' }, { context: SYS });
}, 300_000);

afterAll(async () => {
  await stack?.stop?.();
  rmSync(dir, { recursive: true, force: true });
});

describe('#42790: fields a code package adds to Users and Organizations', () => {
  it('before the install the field does not exist, and a write of it is refused', async () => {
    expect(await patchUser('admin', 'alice', { acme_badge: 'x' })).toMatchObject({ status: 400, code: 'INVALID_FIELD' });
    expect(await patchOrg('admin', { acme_code: 'x' })).toMatchObject({ status: 400, code: 'INVALID_FIELD' });
  });

  it('after the install an administrator saves it, alone and with a platform field', async () => {
    expect((await call('admin', 'POST', ROUTE, { manifest: MANIFEST })).status).toBe(200);

    expect(await patchUser('admin', 'alice', { acme_badge: 'A-1' })).toMatchObject({ status: 200, dropped: [] });
    expect(await readUser('admin', 'alice', 'acme_badge')).toBe('A-1');
    expect(await patchUser('admin', 'alice', { name: 'Alice Two', acme_badge: 'A-2' })).toMatchObject({ status: 200, dropped: [] });
    expect(await stored('sys_user', uid.alice, 'acme_badge')).toBe('A-2');
    expect(await stored('sys_user', uid.alice, 'name')).toBe('Alice Two');

    expect(await patchOrg('admin', { acme_code: 'O-1' })).toMatchObject({ status: 200, dropped: [] });
    expect(await stored('sys_organization', org, 'acme_code')).toBe('O-1');
    expect(await patchOrg('admin', { timezone: 'Asia/Shanghai', acme_code: 'O-2' })).toMatchObject({ status: 200, dropped: [] });
    expect(await stored('sys_organization', org, 'acme_code')).toBe('O-2');
    expect(await stored('sys_organization', org, 'timezone')).toBe('Asia/Shanghai');
  });

  it('with no field permission a person edits it on their own row only', async () => {
    expect((await patchUser('alice', 'alice', { acme_badge: 'mine' })).status).toBe(200);
    expect(await stored('sys_user', uid.alice, 'acme_badge')).toBe('mine');

    expect(await patchUser('alice', 'bob', { acme_badge: 'theirs' })).toMatchObject(GUARD);
    expect(await stored('sys_user', uid.bob, 'acme_badge')).toBeNull();

    // Only an administrator's set edits organizations, so the field follows it.
    expect(await patchOrg('alice', { acme_code: 'member' })).toMatchObject(GUARD);
    expect(await stored('sys_organization', org, 'acme_code')).toBe('O-2');
  });

  it('an external member edits it on their own row only', async () => {
    expect((await patchUser('ext', 'ext', { acme_badge: 'ext' })).status).toBe(200);
    expect(await stored('sys_user', uid.ext, 'acme_badge')).toBe('ext');
    expect(await patchUser('ext', 'bob', { acme_badge: 'theirs' })).toMatchObject({ status: 404, code: 'RECORD_NOT_FOUND' });
    expect(await stored('sys_user', uid.bob, 'acme_badge')).toBeNull();
  });

  it('a read-only added field is refused, and named', async () => {
    expect(await patchUser('admin', 'alice', { acme_ro: 'x' })).toMatchObject(guardRefusal('acme_ro'));
    const beside = await patchUser('admin', 'alice', { acme_ro: 'x', acme_badge: 'kept' });
    expect(beside.status).toBe(200);
    expect(beside.dropped.map(({ fields, reason }) => ({ fields, reason }))).toEqual([{ fields: ['acme_ro'], reason: 'readonly' }]);
    expect(await stored('sys_user', uid.alice, 'acme_ro')).toBeNull();
    expect(await stored('sys_user', uid.alice, 'acme_badge')).toBe('kept');
  });

  it('every owner column stays refused, also when an extension declares it again as writable', async () => {
    const columns = { sys_user: ownerColumns('sys_user'), sys_organization: ownerColumns('sys_organization') };
    expect(columns.sys_user).toEqual(expect.arrayContaining(['email', 'role', 'banned', 'manager_id']));
    expect(columns.sys_organization).toEqual(expect.arrayContaining(['name', 'slug']));
    const target = { sys_user: () => uid.bob, sys_organization: () => org };
    const rowOf = (object: 'sys_user' | 'sys_organization') => ql.findOne(object, { where: { id: target[object]() }, context: SYS });
    const notRefusedByTheGuard = async (object: 'sys_user' | 'sys_organization') => {
      const others: string[] = [];
      for (const field of columns[object]) {
        const res = await call('admin', 'PATCH', `/data/${object}/${target[object]()}`, { [field]: 'x' });
        if (res.status !== 403 || res.code !== 'PERMISSION_DENIED') others.push(`${object}.${field}: ${res.status} ${res.code}`);
      }
      return others;
    };
    expect([...(await notRefusedByTheGuard('sys_user')), ...(await notRefusedByTheGuard('sys_organization'))]).toEqual([]);

    // Contributed straight to the registry: the install door may refuse such a
    // package first, and the guard must not depend on that door.
    const again = 'com.acme.again';
    const platform = ['organization_id', 'owner_id', 'created_by'];
    try {
      for (const object of ['sys_user', 'sys_organization'] as const) {
        const names = [...new Set([...columns[object], ...platform])];
        const fields = Object.fromEntries(names.map((name) => [name, { type: 'text', label: name, readonly: false }]));
        ql.registry.registerObject({ name: object, fields: { ...fields, again_extra: { type: 'text', label: 'Extra' } } }, again, undefined, 'extend', 300);
        // The control: this is a CODE contribution, and the merged column reads writable.
        expect(ql.registry.getPackagedObjectBase(object).fields).toHaveProperty('again_extra');
        expect(ql.getSchema(object).fields[columns[object][0]!].readonly).not.toBe(true);
        columns[object] = names;
      }
      const before = { sys_user: await rowOf('sys_user'), sys_organization: await rowOf('sys_organization') };
      // Two of them another guard refuses first, and it refuses the whole write.
      expect([...(await notRefusedByTheGuard('sys_user')), ...(await notRefusedByTheGuard('sys_organization'))])
        .toEqual(SERVICE_ACCOUNT_COLUMNS.map((field) => `sys_user.${field}: 400 VALIDATION_FAILED`));
      columns.sys_user = columns.sys_user.filter((field) => !SERVICE_ACCOUNT_COLUMNS.includes(field));

      for (const object of ['sys_user', 'sys_organization'] as const) {
        const unchanged = async () => {
          const row = await rowOf(object);
          for (const field of columns[object]) expect(row[field], `${object}.${field}`).toEqual(before[object][field]);
        };
        await unchanged();
        const [open, value] = { sys_user: ['name', 'Bob Two'], sys_organization: ['sort_order', 7] }[object] as [string, unknown];
        const sent = Object.fromEntries(columns[object].map((field) => [field, 'x']));
        const beside = await call('admin', 'PATCH', `/data/${object}/${target[object]()}`, { ...sent, [open]: value });
        expect(beside.status).toBe(200);
        expect(beside.dropped.flatMap((d) => d.fields).sort()).toEqual([...columns[object]].sort());
        expect((await rowOf(object))[open]).toBe(value);
        await unchanged();
      }
    } finally {
      ql.registry.unregisterObjectsByPackage(again);
    }
  }, 120_000);

  it('a field added through the interface stays refused', async () => {
    const custom = `${APP}.custom`;
    ql.registry.registerObject(
      { name: 'sys_user', _provenance: 'org', fields: { zz_stored: { type: 'text', label: 'Stored' } } }, custom, undefined, 'extend', 400,
    );
    try {
      expect(await patchUser('admin', 'bob', { zz_stored: 'x' })).toMatchObject(guardRefusal('zz_stored'));
    } finally {
      ql.registry.unregisterObjectsByPackage(custom);
    }
  });

  it('the package\'s lock is not in force before an administrator accepts it', async () => {
    expect((await patchUser('alice', 'alice', { acme_lock: 'open' })).status).toBe(200);
    expect(await stored('sys_user', uid.alice, 'acme_lock')).toBe('open');
  });

  it('once accepted the lock refuses a person, and the administrator who holds the keeping set saves', async () => {
    await accept('acme_everyone');
    await grant('admin', 'acme_hr');

    expect(await patchUser('alice', 'alice', { acme_lock: 'late' })).toMatchObject(permissionRefusal('acme_lock'));
    expect(await patchUser('alice', 'alice', { acme_lock: 'late', name: 'Alice Three' })).toMatchObject(permissionRefusal('acme_lock'));
    expect(await stored('sys_user', uid.alice, 'acme_lock')).toBe('open');
    expect(await stored('sys_user', uid.alice, 'name')).toBe('Alice Two');

    expect((await patchUser('admin', 'alice', { acme_lock: 'by-admin' })).status).toBe(200);
    expect(await stored('sys_user', uid.alice, 'acme_lock')).toBe('by-admin');
    // The lock names one field; the person still edits the other.
    expect((await patchUser('alice', 'alice', { acme_badge: 'still mine' })).status).toBe(200);
  });

  it('the accepted lock does not reach an external member until a set is granted to them', async () => {
    expect((await patchUser('ext', 'ext', { acme_lock: 'ext' })).status).toBe(200);
    await grant('ext', 'acme_everyone');
    expect(await patchUser('ext', 'ext', { acme_lock: 'late' })).toMatchObject(permissionRefusal('acme_lock'));
    expect(await stored('sys_user', uid.ext, 'acme_lock')).toBe('ext');
  });

  it('the session carries no added field', async () => {
    const { body } = await call('alice', 'GET', '/auth/get-session');
    expect(body.user.id).toBe(uid.alice);
    expect(Object.keys(body.user).filter((key) => /acme/i.test(key))).toEqual([]);
  });

  it('a disabled package\'s field is refused, and saved again once enabled', async () => {
    ql.registry.disablePackage(APP);
    expect(await patchUser('admin', 'alice', { acme_badge: 'off' })).toMatchObject({ status: 400, code: 'INVALID_FIELD' });
    ql.registry.enablePackage(APP);
    expect((await patchUser('admin', 'alice', { acme_badge: 'on' })).status).toBe(200);
  });

  it('after the uninstall the field is refused as before the install', async () => {
    expect((await call('admin', 'DELETE', `${ROUTE}/${APP}`)).status).toBe(200);
    expect(await patchUser('admin', 'alice', { acme_badge: 'x' })).toMatchObject({ status: 400, code: 'INVALID_FIELD' });
    expect(await patchUser('admin', 'alice', { acme_badge: 'x', name: 'Alice Four' })).toMatchObject({ status: 400, code: 'INVALID_FIELD' });
    expect(await stored('sys_user', uid.alice, 'name')).toBe('Alice Two');
    expect(await patchOrg('admin', { acme_code: 'x' })).toMatchObject({ status: 400, code: 'INVALID_FIELD' });
  });
});
