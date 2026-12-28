// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#44447, ADR-0146 D3, "The interface stage"] An administrator adds fields to
// Users and Organizations in the interface: an `object_extension` of
// `sys_user` or `sys_organization` is saved into the organization
// customization package, published, exported, and installed into another
// environment.
//
// The package takes what an installed app's pair takes: any field type, a
// required field, validation rules, new labels of shipped fields. Two things
// are particular here. A setting that would stop every sign-up is refused at
// the save, because no boot follows a save. And the names an administrator
// adds end in `__c`, as in a pair.
//
// Writing a value into an added field is the write guard's (#44451), not
// judged here.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';

const ORG = 'com.objectstack.organization-customization';
const OTHER = 'com.example.added-fields-other';
const INSTALL = '/marketplace/install-local';
const USER = 'sys_user';
const ORGANIZATION = 'sys_organization';

const app = (id: string, namespace: string) => defineStack({
  manifest: { id, namespace, version: '0.0.1', type: 'app', name: 'Added fields' },
  objects: [{
    name: `${namespace}_note`, label: 'Note', sharingModel: 'public_read_write', fields: { title: { type: 'text', label: 'Title' } },
  }],
} as never);

type Answer = { status: number; body: any };
type Extension = { extend: string } & Record<string, unknown>;

async function call(stack: VerifyStack, token: string, method: string, path: string, body?: unknown): Promise<Answer> {
  const res = await stack.apiAs(token, method, path, body);
  return { status: res.status, body: await res.json().catch(() => null) };
}
const errorOf = ({ body }: Answer) => ({
  code: body?.error?.code ?? body?.code,
  message: String(body?.error?.message ?? body?.error ?? body?.message),
  paths: (body?.issues ?? body?.error?.issues ?? body?.error?.details?.issues ?? []).map((issue: any) => issue.path) as string[],
});
const itemOf = ({ body }: Answer) => body?.data?.item ?? body?.item ?? body?.data ?? body;
const cel = (source: string) => ({ dialect: 'cel', source });
const text = (over: Record<string, unknown> = {}) => ({ type: 'text', label: 'Employee number', ...over });
const rule = (name: string, source: string) => ({ type: 'script', name, message: `Refused by ${name}`, condition: cel(source) });
const onUser = (field: Record<string, unknown>, over: Record<string, unknown> = {}): Extension =>
  ({ extend: USER, fields: { employee_number__c: text(field) }, ...over });

const saveInto = (stack: VerifyStack, token: string, packageId: string, body: Extension, mode = '&mode=draft') =>
  call(stack, token, 'PUT', `/meta/object_extension/${body.extend}?package=${encodeURIComponent(packageId)}${mode}`, body);
const save = (stack: VerifyStack, token: string, body: Extension, mode?: string) => saveInto(stack, token, ORG, body, mode);
/** A draft save past the question a save that drops a live field asks first: what is under test is another answer, or the drop itself. */
const FORCED = '&mode=draft&force=true';
const publish = (stack: VerifyStack, token: string, object: string) =>
  call(stack, token, 'POST', `/meta/object_extension/${object}/publish?package=${encodeURIComponent(ORG)}`, {});
const served = async (stack: VerifyStack, token: string, object: string) =>
  itemOf(await call(stack, token, 'GET', `/meta/object/${object}`));

const PEOPLE: Extension = {
  extend: USER,
  fields: {
    employee_number__c: text({ required: true, defaultValue: 'unset' }),
    mentor__c: { type: 'lookup', label: 'Mentor', reference: USER },
    grade__c: { type: 'select', label: 'Grade', options: [{ value: 'junior', label: 'Junior' }, { value: 'senior', label: 'Senior' }] },
    hired_on__c: { type: 'date', label: 'Hired on' },
  },
  validations: [rule('employee_number_shape__c', "record.employee_number__c == 'none'")],
  fieldPatches: { email: { label: 'Work email' } },
};

describe('dogfood: fields an administrator adds to Users and Organizations', () => {
  let source: VerifyStack;
  let target: VerifyStack;
  let storageDir: string;
  let admin: string;
  let targetAdmin: string;
  const scim = process.env.OS_SCIM_ENABLED;

  const bootSource = () => bootStack(app('com.example.added-fields', 'p44447') as never, { databaseFile: join(storageDir, 'source.db') });

  beforeAll(async () => {
    // The import route answers 501 unless the sign-in library's `admin` plugin is on; this is the env knob that reaches it.
    process.env.OS_SCIM_ENABLED = 'true';
    storageDir = mkdtempSync(join(tmpdir(), 'dogfood-org-added-fields-'));
    source = await bootSource();
    admin = await source.signIn();
    target = await bootStack(app('com.example.added-fields-target', 'q44447') as never, {
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir })],
    });
    targetAdmin = await target.signIn();
    for (const [door, body] of [
      ['/packages/ensure-organization-customization', {}],
      ['/packages', { manifest: { id: OTHER, name: 'Other', version: '0.1.0', type: 'module', scope: 'project', namespace: 'other' } }],
    ] as const) {
      const made = await call(source, admin, 'POST', door, body);
      expect(made.status, JSON.stringify(made.body)).toBe(201);
    }
  }, 600_000);

  afterAll(async () => {
    await source?.stop();
    await target?.stop();
    if (scim === undefined) delete process.env.OS_SCIM_ENABLED;
    else process.env.OS_SCIM_ENABLED = scim;
    if (storageDir) rmSync(storageDir, { recursive: true, force: true });
  });

  it('saves and publishes into a table that holds people: the columns exist, are listed and filtered, and people sign up', async () => {
    await source.signUp('before-44447@example.com');
    const saved = await save(source, admin, PEOPLE);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await served(source, admin, USER)).fields.employee_number__c).toBeUndefined();
    const published = await publish(source, admin, USER);
    expect(published.status, JSON.stringify(published.body)).toBe(200);

    const object = await served(source, admin, USER);
    expect(object.fields.employee_number__c).toMatchObject({ type: 'text', label: 'Employee number' });
    expect(Object.keys(object.fields)).toEqual(expect.arrayContaining(Object.keys(PEOPLE.fields as object)));
    expect(object.fields.email.label).toBe('Work email');
    expect(object.validations.map((v: any) => v.name)).toContain('employee_number_shape__c');

    await source.signUp('after-44447@example.com');
    const imported = await call(source, admin, 'POST', '/auth/admin/import-users', {
      format: 'json', passwordPolicy: 'temporary', mode: 'insert', rows: [{ email: 'imported-44447@example.com', name: 'imported' }],
    });
    expect(imported.status, JSON.stringify(imported.body)).toBe(200);
    const filter = encodeURIComponent(JSON.stringify({ employee_number__c: 'unset' }));
    const listed = await call(source, admin, 'GET', `/data/${USER}?filter=${filter}&fields=email,employee_number__c`);
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
    const rows = listed.body?.data?.records ?? listed.body?.records ?? listed.body?.data;
    expect(rows.map((row: any) => row.email)).toEqual(expect.arrayContaining(['after-44447@example.com', 'imported-44447@example.com']));
  });

  it('the same on Organizations', async () => {
    const saved = await save(source, admin, { extend: ORGANIZATION, fields: { region__c: { type: 'text', label: 'Region' } } }, '');
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await served(source, admin, ORGANIZATION)).fields.region__c).toMatchObject({ type: 'text', label: 'Region' });
    const listed = await call(source, admin, 'GET', `/data/${ORGANIZATION}?fields=name,region__c`);
    expect(listed.status, JSON.stringify(listed.body)).toBe(200);
  });

  it.each<[string, Extension, string]>([
    ['required, no default', onUser({ required: true }), 'fields.employee_number__c'],
    ['required, an empty default', onUser({ required: true, defaultValue: '' }), 'fields.employee_number__c'],
    ['a default below its own minimum', onUser({ type: 'number', min: 5, defaultValue: 1 }), 'fields.employee_number__c'],
    ['unique, a constant default', onUser({ unique: true, defaultValue: 'x' }), 'fields.employee_number__c'],
    ['a rule that refuses every new row', onUser({}, { validations: [rule('given__c', 'record.employee_number__c == null')] }), 'validations[0]'],
  ])('a setting that would stop every sign-up is refused at the save: %s', async (_what, body, path) => {
    for (const mode of [FORCED, '&force=true']) {
      const refused = await save(source, admin, body, mode);
      expect(refused.status, JSON.stringify(refused.body)).toBe(400);
      expect(errorOf(refused)).toMatchObject({ code: 'VALIDATION_ERROR', paths: [path] });
      expect(errorOf(refused).message).toContain('nobody could sign up or be created');
    }
  });

  it('a rule that may refuse only some people is saved, and the answer says so', async () => {
    const saved = await save(source, admin, { ...PEOPLE, validations: [rule('company_only__c', "!record.email.startsWith('owner')")] });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const advisories = saved.body?.advisories ?? saved.body?.data?.advisories;
    expect(advisories?.map((a: any) => [a.rule, a.severity])).toEqual([['extension-sign-up-may-stop', 'warning']]);
    expect(advisories[0].message).toContain("It depends on 'email'");
    expect((await save(source, admin, PEOPLE)).status).toBe(200);
  });

  it.each<[string, string, Extension, number]>([
    ['another sign-in table', ORG, { extend: 'sys_team', fields: { note__c: text() } }, 400],
    ['an app\'s object', ORG, { extend: 'p44447_note', fields: { note__c: text() } }, 400],
    ['an object of a business package the platform delivers', ORG, { extend: 'sys_task', fields: { note__c: text() } }, 400],
    ['an object of no package', ORG, { extend: 'loose_44447', fields: { note__c: text() } }, 400],
    ['a field without the suffix', ORG, { extend: USER, fields: { employee_number: text() } }, 400],
    ['a rule without the suffix', ORG, onUser({}, { validations: [rule('shape', "record.employee_number__c == 'x'")] }), 400],
    ['a shipped field declared again', ORG, { extend: USER, fields: { email: text({ required: true }) } }, 400],
    ['a patch beyond the display properties', ORG, onUser({}, { fieldPatches: { email: { required: false } } }), 422],
    ['field groups', ORG, onUser({}, { fieldGroups: [{ key: 'hr', label: 'HR' }] }), 400],
    ['a default visibility', ORG, onUser({}, { sharingModel: 'private' }), 400],
    ['a platform column in another spelling', ORG, { extend: USER, fields: { emailVerified__c: text() } }, 422],
    ['a formula over a column the platform never returns', ORG, {
      extend: USER, fields: { seen__c: { type: 'formula', label: 'Seen', returnType: 'text', expression: cel('record.dev_seed_credential') } },
    }, 400],
    ['a formula with a computed member name', ORG, {
      extend: USER, fields: { seen__c: { type: 'formula', label: 'Seen', returnType: 'text', expression: cel("record['em' + 'ail']") } },
    }, 400],
    ['a default in another dialect', ORG, {
      extend: USER, fields: { seen__c: text({ defaultValue: { dialect: 'template', source: '{{ record.email }}' } }) },
    }, 400],
    ['another writable package', OTHER, { extend: USER, fields: { employee_number: text() } }, 400],
  ])('refused: %s', async (_what, packageId, body, status) => {
    const { registry } = (await source.kernel.getServiceAsync('objectql')) as any;
    if (body.extend === 'loose_44447') registry.registerObject({ name: body.extend, label: 'Loose', fields: { title: text() } });
    expect(registry.getObject(body.extend), `${body.extend} is registered`).toBeDefined();
    const refused = await saveInto(source, admin, packageId, body, FORCED);
    expect(refused.status, JSON.stringify(refused.body)).toBe(status);
    if (body.extend !== USER) {
      expect(errorOf(refused).message).toContain(body.extend === 'sys_team'
        ? 'takes no fields or rules from another package'
        : "takes fields and rules of 'sys_user' and 'sys_organization' only");
    }
    if (packageId === OTHER) expect(errorOf(refused).message).toContain(`takes fields and rules from package '${ORG}' only`);
  });

  const rollUp = (ops: Record<string, unknown> = {}, over: Record<string, unknown> = {}): Extension => ({
    extend: USER,
    fields: {
      sessions__c: {
        type: 'summary', label: 'Sessions', summaryOperations: { object: 'sys_session', relationshipField: 'user_id', function: 'count', ...ops }, ...over,
      },
    },
  });
  const AT = 'fields.sessions__c.summaryOperations';

  it.each<[string, Extension, string]>([
    ['the largest of a column the platform never returns', rollUp({ function: 'max', field: 'token' }), `${AT}.field`],
    ['one as the relationship field', rollUp({ relationshipField: 'token' }), `${AT}.relationshipField`],
    ['a filter on one', rollUp({ filter: { token: { $gte: 'a' } } }), `${AT}.filter.token`],
    ['the same under $or', rollUp({ filter: { $or: [{ token: { $gte: 'a' } }] } }), `${AT}.filter.$or[0].token`],
    ['the same through a relation', rollUp({ filter: { user_id: { dev_seed_credential: { $gte: 'a' } } } }), `${AT}.filter.user_id.dev_seed_credential`],
    ['a field the child does not have', rollUp({ function: 'max', field: 'nope' }), `${AT}.field`],
    ['a relationship field that is no reference to a person', rollUp({ relationshipField: 'ip_address' }), `${AT}.relationshipField`],
    ['the child\'s own id as the relationship field', rollUp({ relationshipField: 'id' }), `${AT}.relationshipField`],
    ['a function that does not take the field', rollUp({ function: 'max', field: 'ip_address' }), `${AT}.field`],
    ['a filter key the child does not have', rollUp({ filter: { nope: 'a' } }), `${AT}.filter.nope`],
    ['a dotted filter key', rollUp({ filter: { 'user_id.email': 'a' } }), `${AT}.filter`],
    ['`unique`', rollUp({}, { unique: true }), 'fields.sessions__c.unique'],
    ['`unique` spelled with its scope', rollUp({}, { unique: 'global' }), 'fields.sessions__c.unique'],
    ['a unique index over it', { ...rollUp(), indexes: [{ fields: ['sessions__c'], unique: 'global' }] }, 'indexes[0].unique'],
  ])('refused: a roll-up with %s', async (_what, body, path) => {
    const refused = await save(source, admin, body, FORCED);
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect(errorOf(refused)).toMatchObject({ code: 'VALIDATION_ERROR', paths: [path] });
  });

  it('every door that adds a field asks for the same capability: a member without it adds none', async () => {
    const member = await source.signUp('member-44447@example.com');
    const pkg = encodeURIComponent(ORG);
    const exported = await call(source, admin, 'GET', `/packages/${ORG}/export`);
    const targetMember = await target.signUp('member-44447@example.com');
    const answers = [
      await save(source, member, PEOPLE), await save(source, member, PEOPLE, ''), await publish(source, member, USER),
      await call(source, member, 'DELETE', `/meta/object_extension/${USER}?package=${pkg}`),
      await call(source, member, 'POST', `/packages/${ORG}/publish-drafts`, {}),
      await call(target, targetMember, 'POST', INSTALL, { manifest: exported.body.data }),
    ];
    expect(answers.map(({ status }) => status), JSON.stringify(answers.map(errorOf))).toEqual(answers.map(() => 403));
    for (const answer of answers) expect(errorOf(answer).message).toContain('manage_metadata');
    expect((await served(target, targetAdmin, USER)).fields.employee_number__c).toBeUndefined();
  });

  it('a copy of the package under another id adds nothing to Users', async () => {
    const duplicated = await call(source, admin, 'POST', `/packages/${ORG}/duplicate`, { targetPackageId: 'com.example.copy', targetNamespace: 'copied' });
    expect(duplicated.status, JSON.stringify(duplicated.body)).toBe(409);
    const exported = await call(source, admin, 'GET', `/packages/${ORG}/export`);
    const base = 'com.example.added-fields-target';
    for (const [id, over, status, message] of [
      ['com.example.renamed', {}, 422, 'the `__c` suffix is reserved'],
      [`${base}.custom`, { namespace: 'q44447_custom', dependencies: { [base]: '^0.0.1' } }, 400, `takes fields and rules from package '${ORG}' only`],
    ] as const) {
      const installed = await call(target, targetAdmin, 'POST', INSTALL, { manifest: { ...exported.body.data, id, namespace: 'renamed', name: 'Renamed', ...over } });
      expect(installed.status, JSON.stringify(installed.body)).toBe(status);
      expect(errorOf(installed)).toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining(message) });
    }
    expect((await served(target, targetAdmin, USER)).fields.employee_number__c).toBeUndefined();
  });

  it('a rule never takes the name of a rule the platform ships', async () => {
    const shipped = (await served(source, admin, USER)).validations.map((v: any) => v.name).filter((n: string) => !n.endsWith('__c'));
    expect(shipped.length).toBeGreaterThan(0);
    const refused = await save(source, admin, onUser({}, { validations: [rule(shipped[0], 'false')] }), FORCED);
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect(errorOf(refused).paths).toEqual(['validations[0].name']);
  });

  it('an earlier version is restored by a commit revert and by an item rollback', async () => {
    const labelNow = async () => (await served(source, admin, USER)).fields.employee_number__c.label;
    const publishLabelled = async (label: string) => {
      const fields = { ...(PEOPLE.fields as Record<string, any>) };
      fields.employee_number__c = { ...fields.employee_number__c, label };
      expect((await save(source, admin, { ...PEOPLE, fields })).status).toBe(200);
      const published = await call(source, admin, 'POST', `/packages/${ORG}/publish-drafts`, {});
      expect(published.status, JSON.stringify(published.body)).toBe(200);
      expect(await labelNow()).toBe(label);
      return published.body?.data?.commitId as string;
    };
    await publishLabelled('Second');
    const commitId = await publishLabelled('Third');
    const reverted = await call(source, admin, 'POST', `/packages/${ORG}/commits/${commitId}/revert`, {});
    expect(reverted.body?.data, JSON.stringify(reverted.body)).toMatchObject({ success: true, revertedCount: 1, failedCount: 0 });
    expect(await labelNow()).toBe('Second');

    const history = await call(source, admin, 'GET', `/meta/object_extension/${USER}/history`);
    const versions = (history.body?.data?.events ?? history.body?.events ?? history.body?.data ?? []).map((row: any) => row.version);
    const rolledBack = await call(source, admin, 'POST', `/meta/object_extension/${USER}/rollback`,
      { toVersion: Math.min(...versions) });
    expect(rolledBack.status, JSON.stringify(rolledBack.body)).toBe(200);
    expect(await labelNow()).toBe('Employee number');
  });

  it('the export brings the field, a permission set and a view that name it into another environment', async () => {
    const set = {
      name: 'org_customization_hr', label: 'HR',
      objects: { [USER]: { allowRead: true } }, fields: { [`${USER}.employee_number__c`]: { readable: true, editable: true } },
    };
    const view = {
      name: `${USER}.by_number`, object: USER, viewKind: 'list', label: 'By number',
      config: { type: 'grid', columns: ['name', 'employee_number__c'], data: { provider: 'object', object: USER } },
    };
    for (const [type, body] of [['permission', set], ['view', view]] as const) {
      const saved = await call(source, admin, 'PUT', `/meta/${type}/${body.name}?package=${encodeURIComponent(ORG)}`, body);
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    }
    const exported = await call(source, admin, 'GET', `/packages/${ORG}/export`);
    expect(exported.status, JSON.stringify(exported.body)).toBe(200);

    const installed = await call(target, targetAdmin, 'POST', INSTALL, { manifest: exported.body.data });
    expect(installed.status, JSON.stringify(installed.body)).toBe(200);
    expect(installed.body?.data?.written?.map((item: any) => `${item.type}/${item.name}`)).toEqual([
      `object_extension/${ORGANIZATION}`, `object_extension/${USER}`, `permission/${set.name}`, `view/${view.name}`,
    ]);
    expect((await served(target, targetAdmin, USER)).fields.employee_number__c).toMatchObject({ type: 'text' });
    await target.signUp('installed-44447@example.com');
  });

  it('after a restart the fields, the rule and the new label of a shipped field are in force, and people sign up', async () => {
    await source.stop();
    source = await bootSource();
    admin = await source.signIn();
    const object = await served(source, admin, USER);
    expect(object.fields.employee_number__c).toMatchObject({ type: 'text', required: true, defaultValue: 'unset' });
    expect(object.fields.email.label).toBe('Work email');
    expect(object.validations.map((v: any) => v.name)).toContain('employee_number_shape__c');
    expect((await served(source, admin, ORGANIZATION)).fields.region__c).toMatchObject({ type: 'text' });
    await source.signUp('restarted-44447@example.com');
  });

  it('CONTROL: an ordinary roll-up over the same table is computed, and people sign up and sign in', async () => {
    const { fields } = rollUp({ filter: { ip_address: { $ne: 'nowhere' }, user_id: { email: { $ne: 'nobody@example.com' } } } });
    const { fields: latest } = rollUp({ function: 'max', field: 'expires_at' }, { label: 'Signed in until' });
    const saved = await save(source, admin, { ...PEOPLE, fields: { ...(PEOPLE.fields as object), ...(fields as object), latest__c: (latest as any).sessions__c } });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const published = await publish(source, admin, USER);
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    await source.signUp('rolled-up@example.com');
    await source.signIn();
    const list = await call(source, admin, 'GET', '/data/sys_user');
    const rows = (list.body?.data?.records ?? list.body?.records ?? list.body?.data) as Array<Record<string, unknown>>;
    const added = rows.find((row) => row.email === 'rolled-up@example.com');
    expect(added?.sessions__c).toBeGreaterThan(0);
    expect(added?.latest__c).toBeTruthy();
  });

  it('a roll-up on Organizations reads a field of Users: the field stays while it does, and the export brings both', async () => {
    const people = (own: Record<string, unknown>): Extension => ({ ...PEOPLE, fields: { ...(PEOPLE.fields as object), ...own } });
    const field = (name: string) => ({ [`${name}__c`]: text({ label: name }) });
    const reading = (name: string): Extension => ({
      extend: ORGANIZATION,
      fields: {
        region__c: text({ label: 'Region' }),
        members_with__c: {
          type: 'summary', label: 'Members with it',
          summaryOperations: {
            object: 'sys_member', relationshipField: 'organization_id', function: 'count', filter: { user_id: { [`${name}__c`]: { $contains: 'a' } } },
          },
        },
      },
    });
    const store = async (body: Extension) => {
      const saved = await save(source, admin, body, FORCED);
      expect(saved.status, JSON.stringify(saved.body)).toBe(200);
      const published = await publish(source, admin, body.extend);
      expect(published.status, JSON.stringify(published.body)).toBe(200);
    };
    const bring = async () => {
      const exported = await call(source, admin, 'GET', `/packages/${ORG}/export`);
      const installed = await call(target, targetAdmin, 'POST', INSTALL, { manifest: exported.body.data });
      expect(installed.status, JSON.stringify(installed.body)).toBe(200);
      return {
        users: Object.keys((await served(target, targetAdmin, USER)).fields),
        filter: (await served(target, targetAdmin, ORGANIZATION)).fields.members_with__c.summaryOperations.filter,
      };
    };
    await store(people({ ...field('badge'), ...field('spare') }));
    await store(reading('badge'));

    for (const own of [{}, { badge__c: { type: 'number', label: 'badge' } }]) {
      const refused = await save(source, admin, people({ ...own, ...field('spare') }), FORCED);
      expect(refused.status, JSON.stringify(refused.body)).toBe(400);
      expect(errorOf(refused)).toMatchObject({
        code: 'VALIDATION_ERROR', paths: ['fields.badge__c'], message: expect.stringContaining("roll-up 'members_with__c' on 'sys_organization'"),
      });
    }
    // CONTROL: a field no roll-up reads goes.
    await store(people(field('badge')));
    const first = await bring();
    expect(first.users).toContain('badge__c');
    expect(first.filter).toEqual({ user_id: { badge__c: { $contains: 'a' } } });

    // The roll-up moves to a new field and the old one goes: over the older version, neither item could be written alone.
    await store(people({ ...field('badge'), ...field('tag') }));
    await store(reading('tag'));
    await store(people(field('tag')));
    const second = await bring();
    expect(second.users).toContain('tag__c');
    expect(second.users).not.toContain('badge__c');
    expect(second.filter).toEqual({ user_id: { tag__c: { $contains: 'a' } } });

    // A roll-up the file itself cannot compute is refused, and nothing of the file is written.
    const exported = await call(source, admin, 'GET', `/packages/${ORG}/export`);
    const manifest = exported.body.data;
    const users = manifest.objectExtensions.find((extension: any) => extension.extend === USER);
    delete users.fields.tag__c;
    const refused = await call(target, targetAdmin, 'POST', INSTALL, { manifest });
    expect(refused.status, JSON.stringify(refused.body)).toBe(422);
    expect(errorOf(refused).message).toContain("roll-up 'members_with__c' cannot be computed: 'sys_user' has no field 'tag__c'");
    expect(Object.keys((await served(target, targetAdmin, USER)).fields)).toContain('tag__c');

    await store({ extend: ORGANIZATION, fields: { region__c: text({ label: 'Region' }) } });
    await store(PEOPLE);
  });
});
