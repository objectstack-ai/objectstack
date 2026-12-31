// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A save that sets `unique` over rows that already hold duplicates is refused
// before it is stored, driven through `PUT /api/v1/meta/...` on a booted stack
// over a real database file (and on PostgreSQL where `OS_TEST_POSTGRES_URL`
// names an empty database).
//
// Stored, such a rule is only words: the schema sync cannot build the index
// over the rows, says so in its log, and every later duplicate is accepted
// while the author was told the save is live. So the last step of the main
// case is the one that matters: once the duplicates are gone the same save is
// taken, and the DATABASE refuses the next duplicate.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';

import { ensurePair } from './customization-pair.js';

const BASE = 'com.dogfood.unique-over-duplicates';
const PKG = `${BASE}.custom`;
const PHONE = '13900001111';
const PG_URL = process.env.OS_TEST_POSTGRES_URL;

const stackDef = defineStack({
  manifest: { id: BASE, namespace: 'uod', version: '0.0.0', type: 'app', name: 'Unique over duplicates' },
  objects: [
    ObjectSchema.create({
      name: 'uod_shipped',
      label: 'Shipped',
      sharingModel: 'public_read_write',
      fields: { name: Field.text({ label: 'Name' }) },
    }),
  ],
});

type Fields = Record<string, Record<string, unknown>>;
const TEXT: Fields = { name: { type: 'text', label: 'Name' }, phone: { type: 'text', label: 'Phone' } };
const UNIQUE_PHONE: Fields = { ...TEXT, phone: { ...TEXT.phone, unique: true } };

describe.each([
  { engine: 'sqlite file', runs: true },
  { engine: 'postgresql (OS_TEST_POSTGRES_URL)', runs: !!PG_URL },
])('dogfood: `unique` over duplicate rows is refused at the save [$engine]', ({ engine, runs }) => {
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
    if (!runs) return;
    dir = mkdtempSync(join(tmpdir(), 'os-unique-'));
    stack = await bootStack(stackDef, engine === 'sqlite file'
      ? { databaseFile: join(dir, 'app.db') }
      : { databaseDriver: 'postgres', databaseUrl: PG_URL });
    token = await stack.signIn();
    await ensurePair(stack, token, BASE);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it.skipIf(!runs)('refuses the save, forced or drafted, with counts and no value; the rule is real once the duplicates are gone', async () => {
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

  it.skipIf(!runs)('names the losses `force` does lift beside it, and prescribes `force` for neither', async () => {
    const object = 'uod_custom_mixed';
    await seeded(object, [{ name: 'A', phone: PHONE }, { name: 'B', phone: PHONE }]);
    const refused = await save(object, definition(object, { phone: UNIQUE_PHONE.phone }));
    expect(refused.status, refused.text).toBe(409);
    expect(refused.json?.issues?.map((i: any) => [i.code, i.field])).toEqual([['unique_over_duplicates', 'phone'], ['field_removed', 'name']]);
    expect(refused.text).not.toContain('?force=true');
  });

  it.skipIf(!runs)('refuses a declared unique index over the rows that break its whole key, and takes one they do not', async () => {
    const object = 'uod_custom_indexed';
    await seeded(object, [{ name: 'A', phone: PHONE }, { name: 'A', phone: PHONE }, { name: 'A', phone: '1' }]);
    const withIndex = (fields: string[]) =>
      definition(object, TEXT, { indexes: [{ fields, unique: 'organization' }] });
    const refused = await save(object, withIndex(['name', 'phone']));
    expect(refused.status, refused.text).toBe(409);
    expect(refused.json?.issues).toEqual([
      { code: 'unique_over_duplicates', message: expect.stringContaining("The index on 'name', 'phone'") },
    ]);

    const other = 'uod_custom_indexed_ok';
    await seeded(other, [{ name: 'A', phone: '1' }, { name: 'A', phone: '2' }]);
    const taken = await save(other, definition(other, TEXT, { indexes: [{ fields: ['name', 'phone'], unique: 'organization' }] }));
    expect(taken.status, taken.text).toBe(200);
  });

  it.skipIf(!runs)('takes a new unique field on an object with rows, and enforces it', async () => {
    const object = 'uod_custom_added';
    await seeded(object, [{ name: 'A' }, { name: 'B' }]);
    const saved = await save(object, definition(object, { ...TEXT, code: { type: 'text', label: 'Code', unique: true } }));
    expect(saved.status, saved.text).toBe(200);
    await add(object, { name: 'C', code: 'X' });
    const again = await call('POST', `/data/${object}`, { name: 'D', code: 'X' });
    expect(again.status, again.text).toBeGreaterThanOrEqual(400);
  });

  it.skipIf(!runs)('refuses it on a field an extension added to a shipped object', async () => {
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
});
