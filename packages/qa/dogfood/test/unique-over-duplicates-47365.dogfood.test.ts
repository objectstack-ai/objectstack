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
    shipped('uod_extended_draft'),
    shipped('uod_copied_extension'),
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

  /** An extension of `extend` with the one field `badge__c`. */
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
  /** The paths of the rules an install's answer names as not in force. */
  const unenforced = (answer: { json: any }) => ((answer.json?.data?.advisories ?? []) as any[])
    .filter((entry) => entry.rule === 'unique-rule-not-in-force').map((entry) => entry.path).sort();
  /** The log lines an install of `id` wrote for them. */
  const warned: string[] = [];
  const logged = (id: string) => warned.filter((line) => line.includes(`installed ${id}: `) && line.includes('unique'));

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'os-unique-'));
    stack = await bootStack(stackDef, {
      databaseFile: join(dir, 'app.db'),
      extraPlugins: [new MarketplaceInstallLocalPlugin({ controlPlaneUrl: 'off', storageDir: join(dir, 'installed') })],
    });
    token = await stack.signIn();
    await ensurePair(stack, token, BASE);
    const logger = (stack.kernel as any).logger;
    const warn = logger.warn.bind(logger);
    logger.warn = (message: string, ...rest: unknown[]) => { warned.push(String(message)); warn(message, ...rest); };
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

  describe('publishing a draft asks the same question, over the rows of that moment', () => {
    const publish = (name: string, type = 'object', body: unknown = {}) => call('POST', `/meta/${type}/${name}/publish?package=${PKG}`, body);
    const draftOf = async (name: string, pkg = PKG) =>
      (await call('GET', `/meta/object/${name}?package=${pkg}&state=draft`)).json?.item;

    it('refuses a draft whose rule repeated rows now break, forced or not, and keeps the draft; publishes it once they are gone', async () => {
      const object = 'uod_custom_published';
      await seeded(object, [{ name: 'A', phone: PHONE }]);
      expect((await save(object, definition(object, UNIQUE_PHONE), '&mode=draft')).status).toBe(200);
      const second = await add(object, { name: 'B', phone: PHONE });
      for (const body of [{}, { force: true }]) {
        const refused = await publish(object, 'object', body);
        expect(refused.status, refused.text).toBe(409);
        expect(refused.json?.code, refused.text).toBe('DESTRUCTIVE_CHANGE');
        expect(refused.json?.issues).toEqual([
          { code: 'unique_over_duplicates', field: 'phone', message: expect.stringContaining('1 group of duplicates (2 rows)') },
        ]);
        expect(refused.text).not.toContain(PHONE);
        expect(refused.text).not.toContain('?force=true');
      }
      expect((await call('GET', `/meta/object/${object}`)).json?.item?.fields?.phone?.unique ?? false).toBe(false);
      expect((await draftOf(object))?.fields?.phone?.unique).toBe(true);

      expect((await call('DELETE', `/data/${object}/${second}`)).status).toBeLessThan(300);
      const published = await publish(object);
      expect(published.status, published.text).toBe(200);
      const again = await call('POST', `/data/${object}`, { name: 'C', phone: PHONE });
      expect(again.status, again.text).toBeGreaterThanOrEqual(400);
      expect(again.status, again.text).toBeLessThan(500);
    });

    it('asks it for the draft of an extension', async () => {
      expect((await putExtension(extension('uod_extended_draft', false))).status).toBe(200);
      await add('uod_extended_draft', { name: 'A', badge__c: '7' });
      expect((await putExtension(extension('uod_extended_draft', true), '&mode=draft')).status).toBe(200);
      await add('uod_extended_draft', { name: 'B', badge__c: '7' });
      const refused = await publish('uod_extended_draft', 'object_extension');
      expect(refused.status, refused.text).toBe(409);
      expect(refused.json?.issues?.map((i: any) => [i.code, i.field])).toEqual([['unique_over_duplicates', 'badge__c']]);
    });

    it('publishes a draft that makes nothing unique, over any rows', async () => {
      const object = 'uod_custom_relabelled';
      await seeded(object, [{ name: 'A', phone: PHONE }]);
      expect((await save(object, definition(object, TEXT, { label: 'Guest' }), '&mode=draft')).status).toBe(200);
      await add(object, { name: 'B', phone: PHONE });
      const published = await publish(object);
      expect(published.status, published.text).toBe(200);
    });

    it('a package publish with such a draft publishes none of its drafts and names the one it stopped at', async () => {
      const pkg = 'com.dogfood.uod-batch';
      const made = await call('POST', '/packages', { manifest: { id: pkg, name: 'Batch', version: '0.1.0', type: 'module', scope: 'project', namespace: 'uodbatch' } });
      expect(made.status, made.text).toBeLessThan(300);
      const put = (name: string, fields: Fields, more: Record<string, unknown> = {}, query = '') =>
        call('PUT', `/meta/object/${name}?package=${pkg}${query}`, definition(name, fields, more));
      for (const name of ['uodbatch_one', 'uodbatch_two']) expect((await put(name, TEXT)).status).toBe(200);
      const first = await add('uodbatch_two', { name: 'A', phone: PHONE });
      expect((await put('uodbatch_one', TEXT, { label: 'Guest' }, '&mode=draft')).status).toBe(200);
      expect((await put('uodbatch_two', UNIQUE_PHONE, {}, '&mode=draft')).status).toBe(200);
      await add('uodbatch_two', { name: 'B', phone: PHONE });

      const publishAll = () => call('POST', `/packages/${pkg}/publish-drafts`, {});
      const refused = await publishAll();
      const answer = refused.json?.data ?? refused.json?.error?.details ?? refused.json;
      const failed = answer?.failed ?? refused.json?.failed;
      expect(failed?.map((f: any) => [f.name, f.code]).sort(), refused.text).toEqual([
        ['uodbatch_one', 'BATCH_ABORTED'], ['uodbatch_two', 'DESTRUCTIVE_CHANGE'],
      ]);
      expect(refused.text).toContain('unique_over_duplicates');
      expect(refused.text).not.toContain(PHONE);
      expect((await call('GET', '/meta/object/uodbatch_one')).json?.item?.label).toBe('Visitor');
      for (const name of ['uodbatch_one', 'uodbatch_two']) expect(await draftOf(name, pkg), name).toBeTruthy();

      expect((await call('DELETE', `/data/uodbatch_two/${first}`)).status).toBeLessThan(300);
      const published = await publishAll();
      expect(published.status, published.text).toBe(200);
      expect((await call('GET', '/meta/object/uodbatch_one')).json?.item?.label).toBe('Guest');
      const again = await call('POST', '/data/uodbatch_two', { name: 'C', phone: PHONE });
      expect(again.status, again.text).toBeGreaterThanOrEqual(400);
    });
  });

  describe('a new unique field whose column the save itself fills', () => {
    const grade = (unique: unknown): Fields => ({ ...TEXT, grade: { type: 'text', label: 'Grade', defaultValue: 'standard', unique } });

    it('refuses a constant default over two records, within an organization or not, and takes it over one', async () => {
      const object = 'uod_custom_defaulted';
      await seeded(object, [{ name: 'A' }]);
      const one = 'uod_custom_defaulted_one';
      await seeded(one, [{ name: 'A' }]);
      expect((await save(one, definition(one, grade(true)))).status).toBe(200);

      await add(object, { name: 'B' });
      for (const unique of [true, 'global']) {
        for (const query of ['', '&force=true', '&mode=draft']) {
          const refused = await save(object, definition(object, grade(unique)), query);
          expect(refused.status, `${unique}${query}: ${refused.text}`).toBe(409);
          expect(refused.json?.issues).toEqual([
            { code: 'unique_over_duplicates', field: 'grade', message: expect.stringContaining('1 group of duplicates (2 rows)') },
          ]);
        }
      }
      // The same field without the rule is a save like any other.
      const plain = await save(object, definition(object, grade(false)));
      expect(plain.status, plain.text).toBe(200);
    });

    it('reads the whole key of an index over such a field', async () => {
      const object = 'uod_custom_defaulted_index';
      const [first] = await seeded(object, [{ name: 'A' }, { name: 'A' }, { name: 'B' }]);
      const body = definition(object, grade(false), { indexes: [{ fields: ['name', 'grade'], unique: 'organization' }] });
      const refused = await save(object, body);
      expect(refused.status, refused.text).toBe(409);
      expect(refused.json?.issues?.map((i: any) => i.code)).toEqual(['unique_over_duplicates']);
      expect((await call('DELETE', `/data/${object}/${first}`)).status).toBeLessThan(300);
      const saved = await save(object, body);
      expect(saved.status, saved.text).toBe(200);
    });

    it('asks a draft of one again when it is published', async () => {
      const object = 'uod_custom_defaulted_draft';
      await seeded(object, [{ name: 'A' }]);
      expect((await save(object, definition(object, grade(true)), '&mode=draft')).status).toBe(200);
      await add(object, { name: 'B' });
      const refused = await call('POST', `/meta/object/${object}/publish?package=${PKG}`, {});
      expect(refused.status, refused.text).toBe(409);
      expect(refused.json?.issues?.map((i: any) => [i.code, i.field])).toEqual([['unique_over_duplicates', 'grade']]);
    });

    it('refuses a rename made unique over repeated values of the old column, at the save and at the publish', async () => {
      const mobile: Fields = { name: TEXT.name, mobile: { type: 'text', label: 'Mobile', renamedFrom: ['phone'], unique: true } };
      const object = 'uod_custom_renamed_unique';
      const [first] = await seeded(object, [{ name: 'A', phone: PHONE }, { name: 'B', phone: PHONE }]);
      for (const query of ['', '&force=true', '&mode=draft']) {
        const refused = await save(object, definition(object, mobile), query);
        expect(refused.status, `${query}: ${refused.text}`).toBe(409);
        expect(refused.json?.issues).toEqual([
          { code: 'unique_over_duplicates', field: 'mobile', message: expect.stringContaining('1 group of duplicates (2 rows)') },
        ]);
        expect(refused.text).not.toContain(PHONE);
      }
      expect((await call('DELETE', `/data/${object}/${first}`)).status).toBeLessThan(300);
      const drafted = await save(object, definition(object, mobile), '&mode=draft');
      expect(drafted.status, drafted.text).toBe(200);
      const again = await add(object, { name: 'C', phone: PHONE });
      const refused = await call('POST', `/meta/object/${object}/publish?package=${PKG}`, {});
      expect(refused.status, refused.text).toBe(409);
      expect(refused.json?.issues?.map((i: any) => [i.code, i.field])).toEqual([['unique_over_duplicates', 'mobile']]);
      expect((await call('DELETE', `/data/${object}/${again}`)).status).toBeLessThan(300);

      const published = await call('POST', `/meta/object/${object}/publish?package=${PKG}`, {});
      expect(published.status, published.text).toBe(200);
      const taken = await call('POST', `/data/${object}`, { name: 'D', mobile: PHONE });
      expect(taken.status, taken.text).toBeGreaterThanOrEqual(400);
      expect(taken.status, taken.text).toBeLessThan(500);
    });

    it('takes the rename of a field that was unique already', async () => {
      const object = 'uod_custom_renamed_kept';
      await seeded(object, [{ name: 'A', phone: PHONE }, { name: 'B', phone: '1' }], UNIQUE_PHONE);
      const saved = await save(object, definition(object, { name: TEXT.name, mobile: { type: 'text', label: 'Mobile', renamedFrom: ['phone'], unique: true } }));
      expect(saved.status, saved.text).toBe(200);
    });
  });

  describe('a write that carries a stored or packaged body over is taken as before', () => {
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
      // It names each rule it left off, in the answer and in the log, and none of their values.
      expect(unenforced(installed)).toEqual([`objects.${object}.fields.phone`, 'objects.uod_installed.fields.badge__c']);
      expect(logged(PKG)).toHaveLength(2);
      expect(installed.text).not.toContain(PHONE);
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
      expect(unenforced(installed)).toEqual(['objects.sys_user.fields.badge__c']);
      expect(logged(ORG_PKG)).toHaveLength(1);
      expect(await reported('sys_user')).toEqual([1]);
    });

    it('an upgrade of a package installed as code, and not the version before it', async () => {
      const id = 'com.dogfood.uod-managed';
      const version = (v: string, fields: Fields) => call('POST', '/marketplace/install-local', {
        manifest: { id, version: v, name: 'Managed', type: 'app', namespace: 'uodm', objects: [definition('uodm_item', fields)] },
      });
      const first = await version('0.1.0', TEXT);
      expect(first.status, first.text).toBeLessThan(300);
      expect(unenforced(first)).toEqual([]);
      for (const name of ['A', 'B']) await add('uodm_item', { name, phone: PHONE });
      const upgraded = await version('0.2.0', UNIQUE_PHONE);
      expect(upgraded.status, upgraded.text).toBeLessThan(300);
      expect(unenforced(upgraded)).toEqual(['objects.uodm_item.fields.phone']);
      expect(logged(id)).toHaveLength(1);
      expect(upgraded.text).not.toContain(PHONE);
    });

    it('an unmanaged copy whose table an earlier package left behind with rows', async () => {
      const earlier = 'com.dogfood.uod-earlier';
      const made = await call('POST', '/packages', { manifest: { id: earlier, name: 'Earlier', version: '0.1.0', type: 'module', scope: 'project', namespace: 'uodu' } });
      expect(made.status, made.text).toBeLessThan(300);
      expect((await call('PUT', `/meta/object/uodu_item?package=${earlier}`, definition('uodu_item', TEXT))).status).toBe(200);
      for (const name of ['A', 'B']) await add('uodu_item', { name, phone: PHONE });
      const gone = await call('DELETE', `/packages/${earlier}?keepData=true`);
      expect(gone.status, gone.text).toBeLessThan(300);

      const id = 'com.dogfood.uod-unmanaged';
      const copied = await call('POST', '/marketplace/install-local', {
        installMode: 'unmanaged',
        manifest: { id, version: '0.1.0', name: 'Unmanaged', type: 'app', namespace: 'uodu', installModes: ['unmanaged'], objects: [definition('uodu_item', UNIQUE_PHONE)] },
      });
      expect(copied.status, copied.text).toBeLessThan(300);
      expect(copied.json?.data?.installMode).toBe('unmanaged');
      expect(unenforced(copied)).toEqual(['objects.uodu_item.fields.phone']);
      expect(logged(id)).toHaveLength(1);
    });

    describe('a copy of a package, which names each rule it leaves off in its `notes`', () => {
      const newPackage = async (id: string, namespace: string) => {
        const made = await call('POST', '/packages', { manifest: { id, name: 'Source', version: '0.1.0', type: 'module', scope: 'project', namespace, dependencies: { [BASE]: '^0' } } });
        expect(made.status, made.text).toBeLessThan(300);
      };
      const copyOf = async (source: string, targetPackageId: string, targetNamespace: string) => {
        const copied = await call('POST', `/packages/${source}/duplicate`, { targetPackageId, targetNamespace });
        expect(copied.status, copied.text).toBeLessThan(300);
        const answer = copied.json?.data ?? copied.json;
        expect(answer, copied.text).toMatchObject({ success: true, failed: [] });
        expect(copied.text).not.toContain(PHONE);
        return answer;
      };
      const unique = (name: string, rule: Record<string, unknown>, label = 'Visitor', type = 'object') =>
        ({ type, name, label, code: 'unique_rule_not_in_force', uniqueRule: { ...rule, message: expect.stringContaining('1 group of duplicates (2 rows)') } });

      it('a second copy over the first: a field and an index; the next save puts the rule in force once the rows are corrected', async () => {
        const source = 'com.dogfood.uod-source';
        await newPackage(source, 'uodsrc');
        const saveSource = (body: unknown) => call('PUT', `/meta/object/uodsrc_item?package=${source}`, body);
        const copy = () => copyOf(source, 'com.dogfood.uod-copy', 'uodcopy');
        expect((await saveSource(definition('uodsrc_item', TEXT))).status).toBe(200);
        expect(await copy()).not.toHaveProperty('notes');
        const first = await add('uodcopy_item', { name: 'A', phone: PHONE });
        await add('uodcopy_item', { name: 'A', phone: PHONE });

        const indexed = { indexes: [{ fields: ['name', 'phone'], unique: 'organization' }] };
        expect((await saveSource(definition('uodsrc_item', UNIQUE_PHONE, indexed))).status).toBe(200);
        expect((await copy()).notes).toEqual([unique('uodcopy_item', { field: 'phone', label: 'Phone' }), unique('uodcopy_item', {})]);
        expect(await reported('uodcopy_item')).toEqual([1, 1]);

        expect((await call('DELETE', `/data/uodcopy_item/${first}`)).status).toBeLessThan(300);
        const kept = (await call('GET', '/meta/object/uodcopy_item?package=com.dogfood.uod-copy')).json?.item;
        const saved = await call('PUT', '/meta/object/uodcopy_item?package=com.dogfood.uod-copy', kept);
        expect(saved.status, saved.text).toBe(200);
        const again = await call('POST', '/data/uodcopy_item', { name: 'B', phone: PHONE });
        expect(again.status, again.text).toBeGreaterThanOrEqual(400);
        expect(again.status, again.text).toBeLessThan(500);
        expect(await copy()).not.toHaveProperty('notes');
      });

      it('a copy whose table an earlier package left behind with rows', async () => {
        const earlier = 'com.dogfood.uod-left';
        await newPackage(earlier, 'uodleft');
        expect((await call('PUT', `/meta/object/uodleft_item?package=${earlier}`, definition('uodleft_item', TEXT))).status).toBe(200);
        for (const name of ['A', 'B']) await add('uodleft_item', { name, phone: PHONE });
        expect((await call('DELETE', `/packages/${earlier}?keepData=true`)).status).toBeLessThan(300);

        const source = 'com.dogfood.uod-source-two';
        await newPackage(source, 'uodsrctwo');
        expect((await call('PUT', `/meta/object/uodsrctwo_item?package=${source}`, definition('uodsrctwo_item', UNIQUE_PHONE))).status).toBe(200);
        expect((await copyOf(source, 'com.dogfood.uod-copy-two', 'uodleft')).notes).toEqual([unique('uodleft_item', { field: 'phone', label: 'Phone' })]);
      });

      it('a package that extends its own object: the rule of each is named once, under the item that declares it', async () => {
        const source = 'com.dogfood.uod-source-four';
        await newPackage(source, 'uodself');
        const save = async (phone: Fields, unique: boolean) => {
          const object = await call('PUT', `/meta/object/uodself_item?package=${source}`, definition('uodself_item', phone));
          expect(object.status, object.text).toBe(200);
          const seat = { type: 'text', label: 'Seat', ...(unique ? { unique: 'global' } : {}) };
          const extension = await putExtension({ extend: 'uodself_item', fields: { seat } } as any, '', source);
          expect(extension.status, extension.text).toBe(200);
        };
        const copy = () => copyOf(source, 'com.dogfood.uod-copy-four', 'uodselfcopy');
        await save(TEXT, false);
        expect(await copy()).not.toHaveProperty('notes');
        for (const name of ['A', 'B']) await add('uodselfcopy_item', { name, phone: PHONE, seat: PHONE });
        await save(UNIQUE_PHONE, true);
        expect((await copy()).notes).toEqual([
          unique('uodselfcopy_item', { field: 'phone', label: 'Phone' }),
          unique('uodselfcopy_item', { field: 'seat', label: 'Seat' }, 'Visitor', 'object_extension'),
        ]);
      });

      it('a copied extension of an object the copy does not rename, and not the rule of another package on it', async () => {
        const object = 'uod_copied_extension';
        const source = 'com.dogfood.uod-source-three';
        await newPackage(source, 'uodsrcthree');
        const seat = (unique: boolean) => ({ extend: object, fields: { seat: { type: 'text', label: 'Seat', ...(unique ? { unique: 'global' } : {}) } } });
        const made = await putExtension(seat(false), '', source);
        expect(made.status, made.text).toBe(200);
        for (const name of ['A', 'B']) await add(object, { name, seat: PHONE });
        // A rule an earlier release stored over such rows: today's save refuses it.
        expect((await putExtension(seat(true), '', source)).status).toBe(409);
        const engine = await ql();
        const [row] = await engine.find('sys_metadata', { where: { type: 'object_extension', name: object, package_id: source, state: 'active' }, context: SYSTEM });
        await engine.update('sys_metadata', { id: row.id, metadata: JSON.stringify(seat(true)) }, { context: SYSTEM });
        const other = await install('com.dogfood.uod-other', {
          type: 'app', namespace: 'uodother', dependencies: { [BASE]: '^0' },
          objectExtensions: [{ extend: object, fields: { gate: { type: 'text', label: 'Gate', defaultValue: 'north', unique: 'global' } } }],
        });
        expect(unenforced(other), other.text).toEqual([`objects.${object}.fields.gate`]);

        expect((await copyOf(source, 'com.dogfood.uod-copy-three', 'uodthree')).notes)
          .toEqual([unique(object, { field: 'seat', label: 'Seat' }, 'Shipped', 'object_extension')]);
      });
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
