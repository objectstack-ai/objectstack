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
        { type: 'script', name: 'acme_ok', message: 'no', condition: { dialect: 'cel', source: "record.name == ''" } },
        { type: 'script', name: 'acme_all', message: 'no', condition: { dialect: 'cel', source: "record.name != ''" } },
      ],
    });
    await judge.settle({ beforeSchemaSync: false });
    expect(served().indexes.map((i: any) => i.name)).toEqual(['acme_plain_ix', 'acme_email_ix']);
    expect(served().validations.map((v: any) => v.name)).toEqual(['acme_ok']);
  });

  it('serves the object\'s own field declared again, unless that stops sign-ups', async () => {
    const again = (over: Record<string, unknown>) => boot({ fields: { name: { type: 'text', label: 'Full name', required: true, ...over } } });
    const longer = again({ maxLength: 500 });
    await longer.judge.settle({ beforeSchemaSync: false });
    longer.judge.report();
    expect(longer.served().fields.name.maxLength).toBe(500);
    expect(longer.errors).toEqual([]);
    for (const over of [{ maxLength: 3 }, { unique: true }, { storage: { notNull: true } }]) {
      const { judge, served, errors } = again(over);
      await judge.settle({ beforeSchemaSync: false });
      judge.report();
      expect(served().fields.name).toEqual({ type: 'text', label: 'Full name', required: true });
      expect(errors).toHaveLength(1);
    }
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
      owner: await said({ fields: { name: { type: 'text', label: 'Name', required: true, maxLength: 3 } } }),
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
