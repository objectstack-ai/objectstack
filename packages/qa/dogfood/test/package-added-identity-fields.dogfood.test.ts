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
 *
 * [#44451, ADR-0146 D3] The second suite, on the same server, is the same for
 * the fields an administrator adds in the interface: an `object_extension`
 * stored in the organization customization package.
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
        // The control: this is a CODE contribution, and the merged column is the extension's.
        expect(ql.registry.getPackagedObjectBase(object).fields).toHaveProperty('again_extra');
        expect(ql.getSchema(object).fields[columns[object][0]!].label).toBe(columns[object][0]);
        columns[object] = names;
      }
      const before = { sys_user: await rowOf('sys_user'), sys_organization: await rowOf('sys_organization') };
      expect([...(await notRefusedByTheGuard('sys_user')), ...(await notRefusedByTheGuard('sys_organization'))]).toEqual([]);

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

  it('a stored extension\'s field in any package but the organization\'s stays refused', async () => {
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

describe('#44451: fields an administrator adds to Users and Organizations in the interface', () => {
  const ORG = 'com.objectstack.organization-customization';
  const text = (label: string, more: Record<string, unknown> = {}) => ({ type: 'text', label, ...more });
  const AREA = { type: 'lookup', label: 'Area', reference: 'showcase_category' };
  const put = (type: string, name: string, body: Record<string, unknown>) =>
    call('admin', 'PUT', `/meta/${type}/${name}?package=${ORG}`, body);
  const lockSet = (name: string, everyone: boolean, field: Record<string, boolean>) => put('permission', name, {
    name, label: name, ...(everyone ? { isDefault: true } : {}), objects: {}, fields: { [`sys_user.${name.split('_')[1]}__c`]: field },
  });

  it('an administrator saves it, alone and with a platform field', async () => {
    expect((await call('admin', 'POST', '/packages/ensure-organization-customization', {})).status).toBe(201);
    for (const [object, fields] of [
      ['sys_user', { number__c: text('Employee number'), lock__c: text('Grade'), hide__c: text('Note'), ro__c: text('Synced', { readonly: true }), area__c: AREA }],
      ['sys_organization', { region__c: text('Region') }],
    ] as const) {
      expect(await put('object_extension', object, { extend: object, fields })).toMatchObject({ status: 200 });
    }

    expect(await patchUser('admin', 'alice', { number__c: 'E-1' })).toMatchObject({ status: 200, dropped: [] });
    expect(await patchUser('admin', 'alice', { name: 'Alice Five', number__c: 'E-2' })).toMatchObject({ status: 200, dropped: [] });
    expect(await stored('sys_user', uid.alice, 'number__c')).toBe('E-2');
    expect(await stored('sys_user', uid.alice, 'name')).toBe('Alice Five');
    // A colleague who may read the row reads the value.
    expect(await readUser('bob', 'alice', 'number__c')).toBe('E-2');

    expect(await patchOrg('admin', { region__c: 'EMEA' })).toMatchObject({ status: 200, dropped: [] });
    expect(await stored('sys_organization', org, 'region__c')).toBe('EMEA');
    expect(await patchOrg('alice', { region__c: 'member' })).toMatchObject(GUARD);
  });

  it('a person edits it on their own row only, and nobody writes a read-only one', async () => {
    expect((await patchUser('alice', 'alice', { number__c: 'mine' })).status).toBe(200);
    expect(await stored('sys_user', uid.alice, 'number__c')).toBe('mine');
    expect(await patchUser('alice', 'bob', { number__c: 'theirs' })).toMatchObject(GUARD);
    expect(await stored('sys_user', uid.bob, 'number__c')).toBeNull();
    expect(await patchUser('admin', 'alice', { ro__c: 'x' })).toMatchObject(guardRefusal('ro__c'));
  });

  it('a reference is emptied when the record it names is deleted, on every person that names it', async () => {
    const made = await call('admin', 'POST', '/data/showcase_category', { name: 'Area 1' });
    expect(made.status, made.message).toBe(201);
    const area = String((made.body.record ?? made.body.data?.record ?? made.body.data).id);
    for (const who of ['alice', 'bob'] as const) {
      const saved = await patchUser('admin', who, { area__c: area });
      expect(saved.status, saved.message).toBe(200);
      expect(await stored('sys_user', uid[who], 'area__c')).toBe(area);
    }
    const number = await stored('sys_user', uid.alice, 'number__c');
    // The platform empties it as the person who deletes; the guard sees that write too.
    const deleted = await call('admin', 'DELETE', `/data/showcase_category/${area}`);
    expect(deleted.status, deleted.message).toBe(200);
    expect(await stored('sys_user', uid.alice, 'area__c')).toBeNull();
    expect(await stored('sys_user', uid.bob, 'area__c')).toBeNull();
    expect(await stored('sys_user', uid.alice, 'number__c')).toBe(number);
  });

  it('every other door answers the same: a batch, an API key, a flow that runs as the person', async () => {
    const key = String((await call('alice', 'POST', '/keys', { name: 'added-fields' })).body.data.key);
    const automation: any = await stack.kernel.getServiceAsync('automation');
    let flows = 0;
    const doors: Record<string, (data: Record<string, unknown>) => Promise<{ status: number; text: string }>> = {
      batch: async (data) => {
        const res = await stack.apiAs(tok.alice, 'POST', '/batch', { operations: [{ action: 'update', object: 'sys_user', id: uid.alice, data }] });
        return { status: res.status, text: await res.text() };
      },
      key: async (data) => {
        const res = await stack.api(`/data/sys_user/${uid.alice}`, {
          method: 'PATCH', headers: { 'x-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        });
        return { status: res.status, text: await res.text() };
      },
      flow: async (data) => {
        const name = `added_fields_${flows++}`;
        automation.registerFlow(name, {
          name, label: name, description: 'One update.', type: 'autolaunched', status: 'active', runAs: 'user',
          nodes: [
            { id: 'start', type: 'start', label: 'Start' },
            { id: 'save', type: 'update_record', label: 'Save', config: { objectName: 'sys_user', filter: { id: uid.alice }, fields: data } },
            { id: 'end', type: 'end', label: 'End' },
          ],
          edges: [{ id: 'e1', source: 'start', target: 'save' }, { id: 'e2', source: 'save', target: 'end' }],
        });
        const res = await stack.apiAs(tok.alice, 'POST', `/automation/${name}/trigger`, {});
        return { status: res.status, text: await res.text() };
      },
    };
    const email = await stored('sys_user', uid.alice, 'email');
    for (const [door, send] of Object.entries(doors)) {
      expect((await send({ number__c: door })).status, door).toBe(200);
      expect(await stored('sys_user', uid.alice, 'number__c')).toBe(door);
      for (const field of ['ro__c', 'email']) {
        const refused = await send({ [field]: 'x@y.test' });
        expect(refused.status, `${door} ${field}: ${refused.text}`).toBe(door === 'flow' ? 400 : 403);
        expect(refused.text).toContain(`None of the submitted fields (${field}) are editable`);
      }
    }
    expect(await stored('sys_user', uid.alice, 'ro__c')).toBeNull();
    expect(await stored('sys_user', uid.alice, 'email')).toBe(email);
  });

  it('a self-registration that names an added field creates the account and saves none of them', async () => {
    const opened = await stack.raw('/api/settings/auth', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok.admin}` },
      body: JSON.stringify({ values: { audience_posture: 'open', audience_self_registration_permission_set: 'showcase_contributor' } }),
    });
    expect(opened.status, await opened.clone().text()).toBe(200);
    const email = 'self@package-fields.test';
    const signedUp = await stack.api('/auth/sign-up/email', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'Member!Pass123', name: 'self', number__c: 'S-1', ro__c: 'S-2' }),
    });
    expect(signedUp.status, await signedUp.clone().text()).toBe(200);
    const row = await ql.findOne('sys_user', { where: { email }, context: SYS });
    expect(row).toMatchObject({ email, number__c: null, ro__c: null });
  });

  it('a set of the same package locks the field once everyone holds it, and the administrator\'s set keeps it', async () => {
    expect(await lockSet('org_lock_everyone', true, { readable: true, editable: false })).toMatchObject({ status: 200 });
    expect(await lockSet('org_lock_hr', false, { readable: true, editable: true })).toMatchObject({ status: 200 });
    // Saved is not in force: nobody holds the set yet.
    expect((await patchUser('alice', 'alice', { lock__c: 'open' })).status).toBe(200);

    await accept('org_lock_everyone');
    await grant('admin', 'org_lock_hr');
    expect(await patchUser('alice', 'alice', { lock__c: 'late' })).toMatchObject(permissionRefusal('lock__c'));
    expect(await stored('sys_user', uid.alice, 'lock__c')).toBe('open');
    expect((await patchUser('admin', 'alice', { lock__c: 'by-admin' })).status).toBe(200);
    expect(await stored('sys_user', uid.alice, 'lock__c')).toBe('by-admin');
    expect((await patchUser('alice', 'alice', { number__c: 'still mine' })).status).toBe(200);
  });

  it('with the read withheld, the person does not see their own value', async () => {
    expect((await patchUser('admin', 'alice', { hide__c: 'secret' })).status).toBe(200);
    expect(await readUser('alice', 'alice', 'hide__c')).toBe('secret');
    expect(await lockSet('org_hide_everyone', true, { readable: false, editable: false })).toMatchObject({ status: 200 });
    await accept('org_hide_everyone');
    expect(await readUser('alice', 'alice', 'hide__c')).toBeNull();
    expect(await stored('sys_user', uid.alice, 'hide__c')).toBe('secret');
  });

  it('a field taken out is refused at once, and no identity column ends in the suffix an added name needs', async () => {
    const without = { extend: 'sys_user', fields: { lock__c: text('Grade'), hide__c: text('Note') } };
    // The save asks first; `force` is the administrator's yes.
    expect(await put('object_extension', 'sys_user', without)).toMatchObject({ status: 409, code: 'DESTRUCTIVE_CHANGE' });
    expect(await call('admin', 'PUT', `/meta/object_extension/sys_user?package=${ORG}&force=true`, without)).toMatchObject({ status: 200 });
    expect(await patchUser('admin', 'alice', { number__c: 'late' })).toMatchObject({ status: 400, code: 'INVALID_FIELD' });
    expect((await call('admin', 'DELETE', `/meta/object_extension/sys_organization?package=${ORG}`)).status).toBe(200);
    expect(await patchOrg('admin', { region__c: 'late' })).toMatchObject({ status: 400, code: 'INVALID_FIELD' });
    for (const object of ['sys_user', 'sys_organization']) {
      expect(Object.keys(ql.registry.getPackagedObjectOwner(object).definition.fields).filter((name) => name.endsWith('__c'))).toEqual([]);
    }
  });
});
