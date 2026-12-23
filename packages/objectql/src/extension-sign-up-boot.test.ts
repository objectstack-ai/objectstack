// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42788] The boot's judge of extensions that would stop people from signing
 * up, on an engine with no database. What a real server does with each setting
 * is held by `extension-sign-up-boot.dogfood.test.ts` in `@objectstack/dogfood`;
 * this file holds what that one cannot see: what is read, when, and what is
 * said.
 */

import { describe, expect, it, vi } from 'vitest';
import { ObjectQL } from './engine.js';
import { ExtensionSignUpBoot } from './extension-sign-up-boot.js';

const APP = 'com.acme.people';

const SYS_USER = {
  name: 'sys_user', label: 'User', managedBy: 'better-auth',
  fields: {
    id: { type: 'text', label: 'ID', required: true, readonly: true },
    name: { type: 'text', label: 'Name', required: true },
    email: { type: 'email', label: 'Email', required: true },
    role: { type: 'text', label: 'Role' },
    banned: { type: 'boolean', label: 'Banned', defaultValue: false },
  },
};

interface Setup {
  owner?: Record<string, unknown>;
  /** The columns the driver lists; `undefined` ⇒ a driver that cannot say. */
  columns?: string[];
}

function boot(extension: Record<string, unknown>, { owner = SYS_USER, columns }: Setup = {}, packageId: string | undefined = APP) {
  const ql = new ObjectQL();
  ql.registry.registerObject(structuredClone(owner) as never, 'com.objectstack.plugin-auth', undefined, 'own');
  const extend = (body: Record<string, unknown>, id = packageId): void => {
    ql.registry.registerObject({ name: owner.name, ...body } as never, id as string, undefined, 'extend');
  };
  extend(extension);
  const listPhysicalColumns = vi.fn(async () => columns!);
  vi.spyOn(ql, 'getDriverForObject').mockReturnValue((columns ? { listPhysicalColumns } : {}) as never);
  const errors: string[] = [];
  const warnings: string[] = [];
  const judge = new ExtensionSignUpBoot(ql, {
    error: (message) => { errors.push(message); }, warn: (message) => { warnings.push(message); },
  });
  const served = (): any => ql.registry.getObject(owner.name as string);
  return { ql, judge, errors, warnings, served, extend, listPhysicalColumns };
}

const code = (body: Record<string, unknown> = {}) => ({ fields: { acme_code: { type: 'text', label: 'Code', ...body } } });

describe('ExtensionSignUpBoot (#42788)', () => {
  it('reads no column and changes nothing when there is nothing to refuse', async () => {
    const { ql, judge, errors, warnings, listPhysicalColumns } = boot(code({ required: true, defaultValue: 'x' }), { columns: [] });
    const register = vi.spyOn(ql.registry, 'registerObject');
    expect(await judge.settle({ beforeSchemaSync: true })).toEqual([]);
    judge.report();
    expect(listPhysicalColumns).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    expect([...errors, ...warnings]).toEqual([]);
  });

  it('does not judge an extension of an object the sign-in library does not manage', async () => {
    const { judge, served, errors } = boot(code({ required: true }), { owner: { ...SYS_USER, managedBy: undefined }, columns: [] });
    await judge.settle({ beforeSchemaSync: true });
    judge.report();
    expect(served().fields.acme_code.required).toBe(true);
    expect(errors).toEqual([]);
  });

  it('keeps the field when the driver cannot list columns, or its listing fails', async () => {
    const unknown = boot(code({ required: true }));
    await unknown.judge.settle({ beforeSchemaSync: true });
    expect(unknown.served().fields.acme_code).toMatchObject({ type: 'text' });
    expect(unknown.served().fields.acme_code.required).toBeUndefined();

    const failing = boot(code({ required: true }), { columns: [] });
    failing.listPhysicalColumns.mockRejectedValue(new Error('no catalog'));
    await failing.judge.settle({ beforeSchemaSync: true });
    expect(failing.served().fields.acme_code).toBeDefined();
  });

  it('asks for the columns once, and keeps its answer after the schema sync', async () => {
    const { judge, served, listPhysicalColumns } = boot(code({ required: true }), { columns: ['id'] });
    expect(await judge.settle({ beforeSchemaSync: true })).toEqual([{ object: 'sys_user', packageId: APP }]);
    expect(await judge.settle({ beforeSchemaSync: true })).toEqual([]);
    expect(await judge.settle({ beforeSchemaSync: false })).toEqual([]);
    expect(served().fields.acme_code).toBeUndefined();
    expect(listPhysicalColumns).toHaveBeenCalledTimes(1);
  });

  it('puts the field back as written once a hook that may fill it is registered in code', async () => {
    const written = code({ required: true, storage: { notNull: true } });
    const { ql, judge, served, errors, warnings } = boot(written, { columns: ['id'] });
    await judge.settle({ beforeSchemaSync: true });
    expect(served().fields.acme_code).toBeUndefined();
    ql.registerHook('beforeInsert', async () => {}, { object: 'sys_user' });
    expect(await judge.settle({ beforeSchemaSync: false })).toEqual([{ object: 'sys_user', packageId: APP }]);
    judge.report();
    expect(served().fields.acme_code).toMatchObject(written.fields.acme_code);
    expect(errors).toEqual([]);
    expect(warnings).toHaveLength(1);
  });

  it('reports the hook change also when a late registration judged in between', async () => {
    const { ql, judge } = boot(code({ required: true }), { columns: ['id'] });
    await judge.settle({ beforeSchemaSync: true });
    ql.registerHook('beforeInsert', async () => {}, { object: 'sys_user' });
    judge.judgeLate();
    expect(await judge.settle({ beforeSchemaSync: false })).toEqual([{ object: 'sys_user', packageId: APP }]);
  });

  it('a global hook that names no package lifts nothing', async () => {
    const { ql, judge, errors } = boot(code({ required: true }));
    ql.registerHook('beforeInsert', async () => {});
    await judge.settle({ beforeSchemaSync: false });
    judge.report();
    expect(errors).toHaveLength(1);
  });

  it('judges a registration that replaces an earlier one, and says only what is new', async () => {
    const { judge, served, errors, extend } = boot(code({ required: true }));
    await judge.settle({ beforeSchemaSync: false });
    judge.report();
    judge.report();
    expect(errors).toHaveLength(1);
    extend(code({ required: true, defaultValue: 'x' }));
    judge.judgeLate();
    judge.report();
    expect(served().fields.acme_code).toMatchObject({ required: true, defaultValue: 'x' });
    expect(errors).toHaveLength(1);
    extend(code({ unique: true, defaultValue: 'x' }));
    judge.judgeLate();
    judge.report();
    expect(errors).toHaveLength(2);
  });

  it('ignores the right index and rule when an earlier one stays', async () => {
    const { judge, served } = boot({
      indexes: [
        { name: 'acme_plain_ix', fields: ['name'] },
        { name: 'acme_role_ix', fields: ['role'], unique: true },
        { name: 'acme_email_ix', fields: ['email'], unique: true },
      ],
      validations: [
        { type: 'script', name: 'acme_ok', message: 'no', condition: { dialect: 'cel', source: 'false' } },
        { type: 'script', name: 'acme_all', message: 'no', condition: { dialect: 'cel', source: 'true' } },
      ],
    });
    await judge.settle({ beforeSchemaSync: false });
    expect(served().indexes.map((i: any) => i.name)).toEqual(['acme_plain_ix', 'acme_email_ix']);
    expect(served().validations.map((v: any) => v.name)).toEqual(['acme_ok']);
  });

  describe('one of the object\'s own fields, declared again', () => {
    const judged = async (field: string, over: Record<string, unknown>) => {
      const setup = boot({ fields: { [field]: { type: 'text', label: 'Again', ...over } } });
      await setup.judge.settle({ beforeSchemaSync: false });
      setup.judge.report();
      return { ...setup, field: setup.served().fields[field] };
    };

    it.each<[string, string, Record<string, unknown>]>([
      ['a longer name', 'name', { required: true, maxLength: 500 }],
      ['unique, on a column that differs for each person', 'name', { required: true, unique: true }],
      ['NOT NULL, on a column the library writes', 'name', { required: true, storage: { notNull: true } }],
    ])('is served as declared, and nothing is said: %s', async (_what, field, over) => {
      const { errors, warnings, field: served } = await judged(field, over);
      expect(served).toMatchObject(over);
      expect([...errors, ...warnings]).toEqual([]);
    });

    it.each<[string, string, Record<string, unknown>]>([
      ['a shorter name', 'name', { required: true, maxLength: 3 }],
      ['a narrower choice', 'role', { type: 'select', options: [{ label: 'Admin', value: 'admin' }] }],
    ])('is kept with a warning where it may stop only some: %s', async (_what, field, over) => {
      const { errors, warnings, field: served } = await judged(field, over);
      expect(served).toMatchObject(over);
      expect(errors).toEqual([]);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('so the server keeps it');
    });

    it.each<[string, string, Record<string, unknown>]>([
      ['as a number', 'name', { type: 'number', required: true }],
      ['unique, on a column every new person shares', 'role', { unique: true }],
      ['required, on a column the library leaves empty', 'banned', { type: 'text', required: true }],
      ['a default its own limit refuses', 'banned', { type: 'text', defaultValue: 'long', maxLength: 3 }],
    ])('keeps only its display properties where it stops everyone: %s', async (_what, field, over) => {
      const { errors, field: served } = await judged(field, over);
      expect(served).toEqual({ ...(SYS_USER.fields as any)[field], label: 'Again' });
      expect(errors).toHaveLength(1);
    });
  });

  describe('a validation rule that refuses the row tried', () => {
    const judged = async (condition: string, fields: Record<string, unknown> = {}, rule: Record<string, unknown> = {}) => {
      const setup = boot({
        fields, validations: [{ type: 'script', name: 'acme_rule', message: 'No', condition: { dialect: 'cel', source: condition }, ...rule }],
      });
      await setup.judge.settle({ beforeSchemaSync: false });
      setup.judge.report();
      return { ...setup, names: (setup.served().validations ?? []).map((v: any) => v.name) };
    };
    const field = (over: Record<string, unknown> = {}) => ({ acme_code: { type: 'text', label: 'Code', ...over } });

    it.each<[string, string, Record<string, unknown>?, Record<string, unknown>?]>([
      ['the company\'s addresses only', "!record.email.endsWith('@acme.com')"],
      ['by index', "record['email'] != 'boss@acme.com'"],
      ['by optional read', "record.?email.orValue('') != 'boss@acme.com'"],
      ['only people an administrator creates', 'current_user.id == null'],
      ['a column another way in may write', 'record.banned == false'],
      ['the time', "now() > timestamp('2020-01-01T00:00:00Z')"],
      ['the whole record', 'size(record) > 0'],
      ['a field computed from the address', "record.acme_code != 'x'", field({ defaultValue: { dialect: 'cel', source: 'record.email' } })],
      ['a field that starts with the time', 'record.acme_code != null', field({ type: 'datetime', defaultValue: 'NOW()' })],
      ['what an added field points to', 'record.acme_team.closed != false', { acme_team: { type: 'lookup', reference: 'acme_team', label: 'Team', defaultValue: 'team_1' } }],
      ['an added column the engine stamps', 'record.created_by == null', { created_by: { type: 'text', label: 'Made by' } }],
      ['a field computed on every write', "record.acme_code != 'x'", field({ expression: { dialect: 'cel', source: 'record.email' } })],
      ['a format of the address', '', undefined, { type: 'format', field: 'email', regex: '@acme[.]com$', condition: undefined }],
      ['one branch of a condition', '', undefined, {
        type: 'conditional', condition: undefined, when: { dialect: 'cel', source: 'true' },
        then: { type: 'format', name: 'acme_inner', message: 'No', field: 'email', regex: '@acme[.]com$' },
      }],
    ])('is kept, with a warning, where it may let others in: %s', async (_what, condition, fields, rule) => {
      const { names, errors, warnings } = await judged(condition, fields, rule);
      expect(names).toEqual(['acme_rule']);
      expect(errors).toEqual([]);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain("'acme_rule'");
      expect(warnings[0]).toContain('so the server keeps it');
    });

    it.each<[string, string, Record<string, unknown>?, Record<string, unknown>?]>([
      ['always', 'true'],
      ['on every new row', 'previous == null'],
      ['an added field with no default', 'isBlank(record.acme_code)', field()],
      ['an added field with a fixed default', "record.acme_code == 'x'", field({ defaultValue: 'x' })],
      ['an added field computed from another', "record.acme_code == 'ab'",
        { acme_base: { type: 'text', label: 'Base', defaultValue: 'a' }, ...field({ defaultValue: { dialect: 'cel', source: "record.acme_base + 'b'" } }) }],
      ['a field that does not exist', 'record.no_such_field > 3'],
      ['a format of a fixed default', '', field({ defaultValue: 'x' }), { type: 'format', field: 'acme_code', regex: '^y$', condition: undefined }],
    ])('is ignored where it refuses everyone: %s', async (_what, condition, fields, rule) => {
      const { names, errors } = await judged(condition, fields, rule);
      expect(names).toEqual([]);
      expect(errors).toHaveLength(1);
    });
  });

  describe('a demand for a value that may stop only some people', () => {
    const REFUSES = "!record.email.endsWith('@acme.com')";
    const judged = async (fields: Record<string, unknown>) => {
      const setup = boot({ fields });
      await setup.judge.settle({ beforeSchemaSync: false });
      setup.judge.report();
      return { ...setup, fields: setup.served().fields };
    };
    const when = (source: string) => ({ dialect: 'cel', source });

    it.each<[string, Record<string, unknown>]>([
      ['requiredWhen on the address', { requiredWhen: when(REFUSES) }],
      ['required, shown by the address', { required: true, visibleWhen: when(REFUSES) }],
      ['required, with a default for some addresses', { required: true, defaultValue: when("record.email.endsWith('@acme.com') ? 'x' : ''") }],
      ['NOT NULL, with a default for some addresses', { storage: { notNull: true }, defaultValue: when("record.email.endsWith('@acme.com') ? 'x' : null") }],
    ])('is kept, with a warning: %s', async (_what, over) => {
      const { errors, warnings, fields } = await judged({ acme_code: { type: 'text', label: 'Code', ...over } });
      expect(fields.acme_code).toMatchObject(over);
      expect(errors).toEqual([]);
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('so the server keeps it');
    });

    it.each<[string, Record<string, unknown>, string]>([
      ['a requiredWhen that is true for the tried row', { requiredWhen: when(REFUSES) }, 'requiredWhen'],
      ['a requiredWhen that is false for it', { requiredWhen: when("record.email.startsWith('stranger')") }, 'requiredWhen'],
      ['a visibleWhen that is true for it', { required: true, visibleWhen: when(REFUSES) }, 'visibleWhen'],
      ['a visibleWhen that is false for it', { required: true, visibleWhen: when("record.email.startsWith('stranger')") }, 'visibleWhen'],
      ['a visibleWhen nobody can evaluate', { required: true, visibleWhen: when('noSuchFunction(record.email)') }, 'visibleWhen'],
    ])('hides no NOT NULL that stops everyone: %s', async (_what, over, stays) => {
      const { errors, fields } = await judged({ acme_code: { type: 'text', label: 'Code', storage: { notNull: true }, ...over } });
      expect(fields.acme_code.storage?.notNull).toBeUndefined();
      expect(fields.acme_code[stays]).toEqual(over[stays]);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain('`storage.notNull`');
    });

    it('hides no other demand that stops everyone', async () => {
      const { errors, warnings, fields } = await judged({ acme_code: { type: 'text', label: 'Code', required: true, visibleWhen: when(REFUSES), requiredWhen: when('true') } });
      expect(fields.acme_code.requiredWhen).toBeUndefined();
      expect(fields.acme_code.required).toBe(true);
      expect(errors).toHaveLength(1);
      expect(warnings).toHaveLength(1);
    });

    it('says nothing about a kept demand on a field that is not loaded', async () => {
      const { judge, errors, warnings, served } = boot(code({ storage: { notNull: true }, requiredWhen: when(REFUSES) }), { columns: ['id'] });
      await judge.settle({ beforeSchemaSync: true });
      await judge.settle({ beforeSchemaSync: false });
      judge.report();
      expect(served().fields.acme_code).toBeUndefined();
      expect(errors).toHaveLength(1);
      expect(warnings).toEqual([]);
    });

    it('is kept on one of the object\'s own fields declared again', async () => {
      const { errors, warnings, fields } = await judged({ banned: { type: 'text', label: 'Again', requiredWhen: when(REFUSES) } });
      expect(fields.banned.requiredWhen).toBeDefined();
      expect(errors).toEqual([]);
      expect(warnings).toHaveLength(1);
    });

    it.each<[string, Record<string, unknown>]>([
      ['requiredWhen on what every sign-up writes', { requiredWhen: when("record.role == 'user'") }],
      ['requiredWhen on a column a sign-up leaves at its default', { requiredWhen: when('record.banned == false') }],
      ['required, always shown', { required: true, visibleWhen: when('true') }],
    ])('is ignored where it stops every email sign-up: %s', async (_what, over) => {
      const { errors, fields } = await judged({ acme_code: { type: 'text', label: 'Code', ...over } });
      expect(fields.acme_code).toBeDefined();
      expect(fields.acme_code.required ?? fields.acme_code.requiredWhen).toBeUndefined();
      expect(errors).toHaveLength(1);
    });
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['required, another package\'s hook', { required: true }, 'com.acme.gate'],
    ['unique with a fixed default, its own hook', { unique: true, defaultValue: 'x' }, APP],
  ])('loads a refused field that a hook may write, without the setting: %s', async (_what, body, packageId) => {
    const { ql, judge, errors, served } = boot(code(body), { columns: ['id'] });
    await judge.settle({ beforeSchemaSync: true });
    expect(served().fields.acme_code).toBeUndefined();
    ql.registerHook('beforeInsert', async () => {}, { object: 'sys_user', packageId });
    expect(await judge.settle({ beforeSchemaSync: false })).toEqual([{ object: 'sys_user', packageId: APP }]);
    judge.report();
    expect(served().fields.acme_code).toBeDefined();
    expect(served().fields.acme_code.required).toBeUndefined();
    expect(errors).toHaveLength(1);
    expect(errors[0]!.includes('if it fills the field, people can sign up')).toBe(packageId !== APP);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['another package\'s', { required: true }, 'com.acme.gate'],
    ['its own', { required: true }, APP],
    ['its own, on a unique field', { unique: true, defaultValue: 'x' }, APP],
  ])('keeps a field it loaded for a hook when that hook is gone: %s', async (_what, body, packageId) => {
    const { ql, judge, errors, served, extend } = boot(code(body), { columns: ['id'] });
    await judge.settle({ beforeSchemaSync: true });
    ql.registerHook('beforeInsert', async () => {}, { object: 'sys_user', packageId });
    await judge.settle({ beforeSchemaSync: false });
    ql.unregisterHooksByPackage(packageId);
    extend({ fields: { acme_team: { type: 'text', label: 'Team' } } }, 'com.acme.other');
    judge.judgeLate();
    judge.report();
    expect(served().fields.acme_code).toBeDefined();
    expect(served().fields.acme_code.required).toBeUndefined();
    expect(errors.at(-1)).toContain('The field and its stored data are kept.');
  });

  it('keeps `unique` on a NOT NULL field with a fixed default where a hook may fill it', async () => {
    const field = { unique: true, defaultValue: 'x', storage: { notNull: true } };
    const plain = boot(code(field));
    await plain.judge.settle({ beforeSchemaSync: false });
    expect(plain.served().fields.acme_code.unique).toBeUndefined();
    const hooked = boot(code(field));
    hooked.ql.registerHook('beforeInsert', async () => {}, { object: 'sys_user', packageId: APP });
    await hooked.judge.settle({ beforeSchemaSync: false });
    hooked.judge.report();
    expect(hooked.served().fields.acme_code).toMatchObject(field);
    expect(hooked.errors).toEqual([]);
    expect(hooked.warnings).toHaveLength(1);
  });

  it('serves an ignored rule again when a hook that may fill its field arrives with a later package', async () => {
    const { ql, judge, served, extend, warnings } = boot({
      ...code(), validations: [{ type: 'script', name: 'acme_rule', message: 'No', condition: { dialect: 'cel', source: 'isBlank(record.acme_code)' } }],
    });
    const rules = (): string[] => (served().validations ?? []).map((v: any) => v.name);
    await judge.settle({ beforeSchemaSync: false });
    expect(rules()).toEqual([]);
    ql.registerHook('beforeInsert', async () => {}, { object: 'sys_user', packageId: 'com.acme.gate' });
    extend({ fields: { acme_team: { type: 'text', label: 'Team' } } }, 'com.acme.gate');
    judge.judgeLate();
    judge.report();
    expect(rules()).toEqual(['acme_rule']);
    expect(warnings).toHaveLength(1);
  });

  it.each<[string, { packageId?: string; object: string }, boolean]>([
    ['of the package that adds the field: kept', { packageId: 'com.acme.invites', object: 'sys_user' }, true],
    ['of the package that adds the field, on every object: kept', { packageId: 'com.acme.invites', object: '*' }, true],
    ['that names no package: kept', { object: 'sys_user' }, true],
    ['of a third package, naming the object: kept', { packageId: 'com.acme.gate', object: 'sys_user' }, true],
    ['of a third package, on every object: kept', { packageId: 'com.acme.gate', object: '*' }, true],
    ['of a third package, on another object: ignored', { packageId: 'com.acme.gate', object: 'acme_task' }, false],
    ['of the platform\'s own: ignored', { packageId: 'com.objectstack.plugin-auth.user-locale-case', object: 'sys_user' }, false],
    ['of the platform\'s own, on every object: ignored', { packageId: 'sys:audit', object: '*' }, false],
  ])('a rule that reads another package\'s field, with a hook %s', async (_what, hook, kept) => {
    const { ql, judge, served, errors, warnings, extend } = boot({
      validations: [{ type: 'script', name: 'acme_rule', message: 'No', condition: { dialect: 'cel', source: "record.invite_status != 'accepted'" } }],
    });
    extend({ fields: { invite_status: { type: 'text', label: 'Invitation' } } }, 'com.acme.invites');
    ql.registerHook('beforeInsert', async () => {}, hook);
    await judge.settle({ beforeSchemaSync: false });
    judge.report();
    expect((served().validations ?? []).map((v: any) => v.name)).toEqual(kept ? ['acme_rule'] : []);
    expect(errors).toHaveLength(kept ? 0 : 1);
    expect(warnings).toHaveLength(kept ? 1 : 0);
  });

  it('keeps a rule on an added field that a hook declared by a third package may fill', async () => {
    const { ql, judge, served, warnings } = boot({
      ...code(), validations: [{ type: 'script', name: 'acme_rule', message: 'No', condition: { dialect: 'cel', source: 'isBlank(record.acme_code)' } }],
    });
    ql.registry.installPackage({
      id: 'com.acme.gate', name: 'Gate', version: '1.0.0', type: 'plugin',
      hooks: [{ name: 'gate', object: 'sys_user', events: ['beforeInsert'] }],
    } as never, 'code');
    await judge.settle({ beforeSchemaSync: false });
    judge.report();
    expect((served().validations ?? []).map((v: any) => v.name)).toEqual(['acme_rule']);
    expect(warnings).toHaveLength(1);
  });

  it('keeps ignoring what trying found when another package arrives or the same one is registered again', async () => {
    const written = { validations: [{ type: 'script', name: 'acme_all', message: 'No', condition: { dialect: 'cel', source: 'true' } }] };
    const { judge, served, errors, extend } = boot(structuredClone(written));
    const rules = (): string[] => (served().validations ?? []).map((v: any) => v.name);
    await judge.settle({ beforeSchemaSync: false });
    judge.report();
    expect(rules()).toEqual([]);
    extend(code(), 'com.acme.other');
    judge.judgeLate();
    expect(rules()).toEqual([]);
    extend(structuredClone(written));
    judge.judgeLate();
    judge.judgeLate();
    judge.report();
    expect(rules()).toEqual([]);
    expect(errors).toHaveLength(1);
    // A new version is a new extension: what trying found of the old one says nothing about it.
    extend({ validations: [{ ...written.validations[0], name: 'acme_new' }] });
    judge.judgeLate();
    expect(rules()).toEqual(['acme_new']);
  });

  it('blames no extension for a row the object refuses by itself', async () => {
    const owner = { ...SYS_USER, fields: { ...SYS_USER.fields, code: { type: 'text', label: 'Code', required: true } } };
    const { judge, served, errors } = boot(code({ required: true, defaultValue: 'x' }), { owner });
    await judge.settle({ beforeSchemaSync: false });
    judge.report();
    expect(errors).toEqual([]);
    expect(served().fields.acme_code).toMatchObject({ required: true, defaultValue: 'x' });
  });

  it('says the package, the object, the setting, the fix and what the server did', async () => {
    const said = async (extension: Record<string, unknown>, setup?: Setup): Promise<string> => {
      const { judge, errors } = boot(extension, setup);
      await judge.settle({ beforeSchemaSync: true });
      judge.report();
      expect(errors).toHaveLength(1);
      return errors[0]!;
    };
    const all = {
      absent: await said(code({ required: true }), { columns: ['id'] }),
      kept: await said(code({ required: true, storage: { notNull: true } }), { columns: ['id', 'acme_code'] }),
      unique: await said(code({ unique: true, defaultValue: 'x' })),
      index: await said({ indexes: [{ name: 'acme_ix', fields: ['role'], unique: true }] }),
      owner: await said({ fields: { name: { type: 'number', label: 'Name', required: true } } }),
      rule: await said({ validations: [{ type: 'script', name: 'acme_all', message: 'No', condition: { dialect: 'cel', source: 'true' } }] }),
    };
    for (const line of Object.values(all)) {
      expect(line).toContain(`'${APP}'`);
      expect(line).toContain("'sys_user'");
    }
    if (process.env.SHOW) console.log(JSON.stringify(all, null, 1));
    expect(all.absent).toContain("started without the field 'acme_code'");
    expect(all.kept).toContain('ignores its `required` and its `storage.notNull`');
    expect(all.kept).toContain('`os migrate apply`');
    expect(all.unique).toContain('ignores its `default`');
    expect(all.index).toContain('drop it by hand');
    expect(all.owner).toContain('the display properties');
    expect(all.rule).toContain("rule 'acme_all'");
  });
});
