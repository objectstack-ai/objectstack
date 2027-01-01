// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A save that sets `unique` over rows that already hold duplicates is refused
// before it is stored, driven through `PUT /api/v1/meta/...` on a booted stack
// over a real database file.
//
// Stored, such a rule is only words: the schema sync cannot build the index
// over the rows, says so in its log, and every later duplicate is accepted
// while the author was told the save is live. So the last step of the main
// case is the one that matters: once the duplicates are gone the same save is
// taken, and the DATABASE refuses the next duplicate.
//
// The refusal is for an author's own save. A write that carries a stored or
// packaged body over (an install, the default-visibility write, the stored
// metadata pass) is taken as before, and the rule it leaves off is what the
// driver's drift reading reports.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MarketplaceInstallLocalPlugin } from '@objectstack/cloud-connection';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

import { ensurePair } from './customization-pair.js';

const BASE = 'com.dogfood.unique-over-duplicates';
const PKG = `${BASE}.custom`;
const PHONE = '13900001111';

const ORG_PKG = 'com.objectstack.organization-customization';
const SYSTEM = { isSystem: true } as const;

const shipped = (name: string) => ObjectSchema.create({
  name, label: 'Shipped', sharingModel: 'public_read_write', fields: { name: Field.text({ label: 'Name' }) },
});

const stackDef = defineStack({
  manifest: { id: BASE, namespace: 'uod', version: '0.0.0', type: 'app', name: 'Unique over duplicates' },
  objects: [
    shipped('uod_shipped'),
    shipped('uod_installed'),
    shipped('uod_drafted'),
  ],
});

type Fields = Record<string, Record<string, unknown>>;
const TEXT: Fields = { name: { type: 'text', label: 'Name' }, phone: { type: 'text', label: 'Phone' } };
const UNIQUE_PHONE: Fields = { ...TEXT, phone: { ...TEXT.phone, unique: true } };

describe('dogfood: `unique` over duplicate rows is refused at the save', () => {
  let stack: VerifyStack;
  let token: string;
  let dir: string;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token, method, path, body);
    const text = await res.text();
    return { status: res.status, text, json: (text ? JSON.parse(text) : {}) as any };
  };
  const definition = (name: string, fields: Fields, more: Record<string, unknown> = {}) =>
    ({ name, label: 'Visitor', sharingModel: 'public_read_write', fields, ...more });
  const save = (name: string, body: unknown, query = '') => call('PUT', `/meta/object/${name}?package=${PKG}${query}`, body);
  const add = async (object: string, row: Record<string, unknown>) => {
    const made = await call('POST', `/data/${object}`, row);
    expect(made.status, made.text).toBeLessThan(300);
    return String(made.json?.data?.id ?? made.json?.id);
  };
  /** An object of its own for one case, with its rows; answers the row ids. */
  const seeded = async (name: string, rows: Array<Record<string, unknown>>, fields: Fields = TEXT) => {
    const made = await save(name, definition(name, fields));
    expect(made.status, made.text).toBe(200);
    const ids: string[] = [];
    for (const row of rows) ids.push(await add(name, row));
    return ids;
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-unique-'));
    stack = await bootStack(stackDef, {
      databaseFile: join(dir, 'app.db'),
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(dir, 'installed') })],
    });
    token = await stack.signIn();
    await ensurePair(stack, token, BASE);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('refuses the save, forced or drafted, with counts and no value; the rule is real once the duplicates are gone', async () => {
    const object = 'uod_custom_visitor';
    const [first] = await seeded(object, [
      { name: 'A', phone: PHONE }, { name: 'B', phone: PHONE }, { name: 'C', phone: '13900002222' }, { name: 'D' }, { name: 'E' },
    ]);

    for (const query of ['', '&force=true', '&mode=draft', '&mode=draft&force=true']) {
      const refused = await save(object, definition(object, UNIQUE_PHONE), query);
      expect(refused.status, `${query}: ${refused.text}`).toBe(409);
      expect(refused.json?.code).toBe('DESTRUCTIVE_CHANGE');
      // The two rows with no phone are no duplicates: a unique index takes any number of nulls.
      expect(refused.json?.issues).toEqual([
        { code: 'unique_over_duplicates', field: 'phone', message: expect.stringContaining('1 group of duplicates (2 rows)') },
      ]);
      // ⛔ The rows' values are not this door's to show.
      expect(refused.text).not.toContain(PHONE);
      expect(refused.text).not.toContain('?force=true');
    }
    const live = await call('GET', `/meta/object/${object}`);
    expect(live.json?.item?.fields?.phone?.unique ?? false).toBe(false);

    const gone = await call('DELETE', `/data/${object}/${first}`);
    expect(gone.status, gone.text).toBeLessThan(300);
    const saved = await save(object, definition(object, UNIQUE_PHONE));
    expect(saved.status, saved.text).toBe(200);

    const again = await call('POST', `/data/${object}`, { name: 'F', phone: PHONE });
    expect(again.status, again.text).toBeGreaterThanOrEqual(400);
    expect(again.status, again.text).toBeLessThan(500);
    await add(object, { name: 'G', phone: '13900003333' });

    // A rule that was there already is asked nothing at a later save.
    const renamed = await save(object, definition(object, UNIQUE_PHONE, { label: 'Guest' }));
    expect(renamed.status, renamed.text).toBe(200);
  });

  it('names the losses `force` does lift beside it, and prescribes `force` for neither', async () => {
    const object = 'uod_custom_mixed';
    await seeded(object, [{ name: 'A', phone: PHONE }, { name: 'B', phone: PHONE }]);
    const refused = await save(object, definition(object, { phone: UNIQUE_PHONE.phone }));
    expect(refused.status, refused.text).toBe(409);
    expect(refused.json?.issues?.map((i: any) => [i.code, i.field])).toEqual([['unique_over_duplicates', 'phone'], ['field_removed', 'name']]);
    expect(refused.text).not.toContain('?force=true');
  });

  it('is asked beside a declared rename, which is no loss: the unique rule alone refuses the save, and nothing moves', async () => {
    const object = 'uod_custom_renaming';
    const [first] = await seeded(object, [{ name: 'A', phone: PHONE }, { name: 'B', phone: PHONE }]);
    const renamed = definition(object, { title: { type: 'text', label: 'Title', renamedFrom: ['name'] }, phone: UNIQUE_PHONE.phone });
    const record = async (id: string) => {
      const { json } = await call('GET', `/data/${object}/${id}`);
      return json?.data?.record ?? json?.record ?? json?.data ?? json;
    };
    for (const query of ['', '&force=true']) {
      const refused = await save(object, renamed, query);
      expect(refused.status, `${query}: ${refused.text}`).toBe(409);
      expect(refused.json?.issues?.map((i: any) => [i.code, i.field])).toEqual([['unique_over_duplicates', 'phone']]);
    }
    expect(await record(first!)).toMatchObject({ name: 'A', phone: PHONE });

    const second = await add(object, { name: 'C', phone: '1' });
    expect((await call('DELETE', `/data/${object}/${first}`)).status).toBeLessThan(300);
    const saved = await save(object, renamed);
    expect(saved.status, saved.text).toBe(200);
    expect(await record(second)).toMatchObject({ title: 'C', phone: '1' });
    const again = await call('POST', `/data/${object}`, { title: 'D', phone: PHONE });
    expect(again.status, again.text).toBeGreaterThanOrEqual(400);
    expect(again.status, again.text).toBeLessThan(500);
  });

  it('refuses a declared unique index over the rows that break its whole key, and takes one they do not', async () => {
    const object = 'uod_custom_indexed';
    await seeded(object, [{ name: 'A', phone: PHONE }, { name: 'A', phone: PHONE }, { name: 'A', phone: '1' }]);
    const withIndex = (fields: string[]) =>
      definition(object, TEXT, { indexes: [{ fields, unique: 'organization' }] });
    const refused = await save(object, withIndex(['name', 'phone']));
    expect(refused.status, refused.text).toBe(409);
    expect(refused.json?.issues).toEqual([
      { code: 'unique_over_duplicates', message: expect.stringContaining("The index on 'name', 'phone'") }, // adr0112-ok: D6 field-addressed finding code of the refusal's issues[], not an error.code
    ]);

    const other = 'uod_custom_indexed_ok';
    await seeded(other, [{ name: 'A', phone: '1' }, { name: 'A', phone: '2' }]);
    const taken = await save(other, definition(other, TEXT, { indexes: [{ fields: ['name', 'phone'], unique: 'organization' }] }));
    expect(taken.status, taken.text).toBe(200);
  });

  it('takes a new unique field on an object with rows, and enforces it', async () => {
    const object = 'uod_custom_added';
    await seeded(object, [{ name: 'A' }, { name: 'B' }]);
    const saved = await save(object, definition(object, { ...TEXT, code: { type: 'text', label: 'Code', unique: true } }));
    expect(saved.status, saved.text).toBe(200);
    await add(object, { name: 'C', code: 'X' });
    const again = await call('POST', `/data/${object}`, { name: 'D', code: 'X' });
    expect(again.status, again.text).toBeGreaterThanOrEqual(400);
  });

  it('refuses it on a field an extension added to a shipped object', async () => {
    const extension = (unique: boolean) => ({
      extend: 'uod_shipped',
      fields: { phone__c: { type: 'text', label: 'Phone', ...(unique ? { unique: true } : {}) } },
    });
    const put = (unique: boolean, query = '') =>
      call('PUT', `/meta/object_extension/uod_shipped?package=${PKG}${query}`, extension(unique));
    const made = await put(false);
    expect(made.status, made.text).toBe(200);
    const first = await add('uod_shipped', { name: 'A', phone__c: PHONE });
    await add('uod_shipped', { name: 'B', phone__c: PHONE });
    for (const query of ['', '&force=true']) {
      const refused = await put(true, query);
      expect(refused.status, refused.text).toBe(409);
      expect(refused.json?.issues?.map((i: any) => [i.code, i.field])).toEqual([['unique_over_duplicates', 'phone__c']]);
    }
    expect((await call('DELETE', `/data/uod_shipped/${first}`)).status).toBeLessThan(300);
    const saved = await put(true);
    expect(saved.status, saved.text).toBe(200);
  });

  it('answers an invalid body as invalid, forced or not, and no request can say that it carries a body over', async () => {
    const object = 'uod_custom_invalid';
    await seeded(object, [{ name: 'A', phone: PHONE }, { name: 'B', phone: PHONE }]);
    for (const query of ['', '&force=true', '&mode=draft&force=true']) {
      const refused = await save(object, definition(object, { ...UNIQUE_PHONE, other: { type: 'no_such_type', label: 'Other' } }), query);
      expect(refused.status, `${query}: ${refused.text}`).toBe(422);
    }
    const body = definition(object, UNIQUE_PHONE);
    for (const [sent, query] of [
      [{ ...body, carriesDefinitionOver: true }, ''],
      [body, '&carriesDefinitionOver=true'],
      [{ item: body, carriesDefinitionOver: true, force: true }, '&force=true'],
    ] as const) {
      const refused = await save(object, sent, query);
      expect(refused.status, refused.text).toBeGreaterThanOrEqual(400);
      expect(refused.status, refused.text).toBeLessThan(500);
    }
    const live = await call('GET', `/meta/object/${object}`);
    expect(live.json?.item?.fields?.phone?.unique ?? false).toBe(false);
  });

  describe('a write that carries a stored or packaged body over is taken as before', () => {
    const extension = (extend: string, unique: boolean, more: Record<string, unknown> = {}) =>
      ({ extend, fields: { badge__c: { type: 'text', label: 'Badge', ...(unique ? { unique: 'global' } : {}) } }, ...more });
    const putExtension = (body: { extend: string }, query = '', pkg = PKG) =>
      call('PUT', `/meta/object_extension/${body.extend}?package=${pkg}${query}`, body);
    const ql = async () => (await stack.kernel.getServiceAsync('objectql')) as any;
    /** The groups the drift reading (the boot log line, `os migrate plan`) reports for `object`'s unique rules. */
    const reported = async (object: string) => {
      const engine = await ql();
      const drift = await engine.getDriverForObject(object).detectManagedDrift([engine.registry.getObject(object)]);
      return drift.filter((entry: any) => entry.uniqueConflict).map((entry: any) => entry.uniqueConflict.groups);
    };
    const install = (id: string, body: Record<string, unknown>) => call('POST', '/marketplace/install-local', {
      manifest: { id, version: '0.1.0', name: 'Customization', ...body },
    });

    it('an install of the app\'s customization package: its extension and its object', async () => {
      expect((await putExtension(extension('uod_installed', false))).status).toBe(200);
      for (const name of ['A', 'B']) await add('uod_installed', { name, badge__c: '7' });
      const object = 'uod_custom_in_file';
      await seeded(object, [{ name: 'A', phone: PHONE }, { name: 'B', phone: PHONE }]);
      // The author of the same bodies is asked, forced or not.
      expect((await putExtension(extension('uod_installed', true), '&force=true')).status).toBe(409);
      expect((await save(object, definition(object, UNIQUE_PHONE), '&force=true')).status).toBe(409);

      const installed = await install(PKG, {
        namespace: 'uod_custom', dependencies: { [BASE]: '^0' },
        objects: [definition(object, UNIQUE_PHONE)], objectExtensions: [extension('uod_installed', true)],
      });
      expect(installed.status, installed.text).toBeLessThan(300);
      expect(await reported('uod_installed')).toEqual([1]);
      expect(await reported(object)).toEqual([1]);
    });

    it('an install of the organization customization package', async () => {
      await stack.signUp('second-47365@example.com');
      expect((await call('POST', '/packages/ensure-organization-customization', {})).status).toBeLessThan(300);
      const constant = { extend: 'sys_user', fields: { badge__c: { type: 'text', label: 'Badge', defaultValue: 'none' } } };
      const made = await putExtension(constant, '', ORG_PKG);
      expect(made.status, made.text).toBe(200);
      const forced = await putExtension(extension('sys_user', true), '&force=true', ORG_PKG);
      expect(forced.json?.issues?.map((i: any) => i.code), forced.text).toEqual(['unique_over_duplicates']);

      const installed = await install(ORG_PKG, { name: 'Organization customization', namespace: 'org_customization', objectExtensions: [extension('sys_user', true)] });
      expect(installed.status, installed.text).toBeLessThan(300);
      expect(await reported('sys_user')).toEqual([1]);
    });

    it('a second copy of a package over its first copy', async () => {
      const source = 'com.dogfood.uod-source';
      const made = await call('POST', '/packages', { manifest: { id: source, name: 'Source', version: '0.1.0', type: 'module', scope: 'project', namespace: 'uodsrc' } });
      expect(made.status, made.text).toBeLessThan(300);
      const saveSource = (fields: Fields) => call('PUT', `/meta/object/uodsrc_item?package=${source}`, definition('uodsrc_item', fields));
      const copy = () => call('POST', `/packages/${source}/duplicate`, { targetPackageId: 'com.dogfood.uod-copy', targetNamespace: 'uodcopy' });
      expect((await saveSource(TEXT)).status).toBe(200);
      const first = await copy();
      expect(first.status, first.text).toBeLessThan(300);
      for (const name of ['A', 'B']) await add('uodcopy_item', { name, phone: PHONE });
      expect((await saveSource(UNIQUE_PHONE)).status).toBe(200);
      const again = await copy();
      expect(again.status, again.text).toBeLessThan(300);
      expect((again.json?.data ?? again.json)?.failed ?? [], again.text).toEqual([]);
      expect(await reported('uodcopy_item')).toEqual([1]);
    });

    it('the default-visibility write over a pending draft that declares one', async () => {
      const object = 'uod_drafted';
      expect((await putExtension(extension(object, false))).status).toBe(200);
      const drafted = await putExtension(extension(object, true), '&mode=draft');
      expect(drafted.status, drafted.text).toBe(200);
      for (const name of ['A', 'B']) await add(object, { name, badge__c: '7' });
      expect((await putExtension(extension(object, true), '&mode=draft&force=true')).status).toBe(409);

      const written = await call('PUT', `/security/object-default-visibility/${object}`, { sharingModel: 'private' });
      expect(written.status, written.text).toBe(200);
      const draft = await call('GET', `/meta/object_extension/${object}?package=${PKG}&state=draft`);
      expect(draft.json?.item, draft.text).toMatchObject({ sharingModel: 'private', fields: { badge__c: { unique: 'global' } } });
    });

    it('the stored metadata pass over a draft that declares one', async () => {
      const object = 'uod_custom_stored';
      await seeded(object, []);
      const indexed = (unique: unknown) => definition(object, TEXT, { indexes: [{ fields: ['phone'], unique }] });
      expect((await save(object, indexed('global'), '&mode=draft')).status).toBe(200);
      for (const name of ['A', 'B']) await add(object, { name, phone: PHONE });
      expect((await save(object, indexed('global'), '&mode=draft&force=true')).status).toBe(409);
      // The spelling an earlier release stored, which the pass rewrites to `global`.
      const engine = await ql();
      const [row] = await engine.find('sys_metadata', { where: { type: 'object', name: object, state: 'draft' }, context: SYSTEM });
      const stored = typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata;
      await engine.update('sys_metadata', { id: row.id, metadata: JSON.stringify({ ...stored, indexes: [{ fields: ['phone'], unique: true }] }) }, { context: SYSTEM });

      const passed = await call('POST', '/meta/_migrate-stored', { apply: true });
      expect(passed.status, passed.text).toBe(200);
      const rows = passed.json?.data?.rows ?? passed.json?.rows;
      expect(rows?.find((r: any) => r.name === object && r.state === 'draft'), passed.text).toMatchObject({ outcome: 'rewritten' });
      const draft = await call('GET', `/meta/object/${object}?package=${PKG}&state=draft`);
      expect(draft.json?.item?.indexes).toMatchObject([{ fields: ['phone'], unique: 'global' }]);
    });
  });
});
