// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// GOLDEN REGRESSION — a declared rename is not a destructive change, booted for
// real and driven through `PUT /api/v1/meta/object/:name`.
//
// A field with `renamedFrom` takes the old column over, values and all, but the
// save's safety diff compared the two field maps by key and answered
// `409 DESTRUCTIVE_CHANGE`: the author was told that the data would be lost, and
// sent to `?force=true`, which also silences a real loss.
//
//   1. a field removed beside a new one: 409, and the finding says how to
//      declare the rename;
//   2. the rename declared: 200 without `force`, and the record holds its value
//      under the new key;
//   3. a declared rename the driver cannot carry (the new key has a column of
//      its own already): still 409, with the reason.
//
// Boots a fixture stack of its own, so it stays out of `SHARED_SHOWCASE`.

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { defineStack } from '@objectstack/spec';

import { ensurePair } from './customization-pair.js';

const PKG = 'com.dogfood.declared-rename.custom';
const NAME = 'dfr_custom_request';

const stackDef = defineStack({
  manifest: {
    id: 'com.dogfood.declared-rename',
    namespace: 'dfr',
    version: '0.0.0',
    type: 'app',
    name: 'Declared Rename',
    description: 'An empty app; the object under test is saved at runtime through the metadata door.',
  },
});

type Fields = Record<string, Record<string, unknown>>;
const definition = (fields: Fields) => ({
  name: NAME,
  label: 'Request',
  sharingModel: 'public_read_write',
  fields: { name: { type: 'text', label: 'Name' }, ...fields },
});

describe('dogfood: renaming a field through PUT /meta/object/:name', () => {
  let stack: VerifyStack;
  let token: string;
  let recordId: string;

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await stack.apiAs(token, method, path, body);
    const json: any = await res.json().catch(() => ({}));
    return { status: res.status, json };
  };
  const save = (fields: Fields, force = '') => call('PUT', `/meta/object/${NAME}?package=${PKG}${force}`, definition(fields));
  const record = async () => {
    const { json } = await call('GET', `/data/${NAME}/${recordId}`);
    return json?.data?.record ?? json?.record ?? json?.data ?? json;
  };

  beforeAll(async () => {
    stack = await bootStack(stackDef);
    token = await stack.signIn();
    await ensurePair(stack, token, 'com.dogfood.declared-rename');
    const saved = await save({ stand_in: { type: 'text', label: 'Stand-in' } });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    const created = await call('POST', `/data/${NAME}`, { name: 'R-1', stand_in: 'Lee' });
    expect(created.status, JSON.stringify(created.json)).toBeLessThan(300);
    recordId = String(created.json?.data?.id ?? created.json?.id);
    expect(recordId, JSON.stringify(created.json)).toMatch(/\S/);
  }, 300_000);

  afterAll(async () => {
    await stack?.stop?.();
  });

  it('an undeclared rename answers 409 and says how to declare it', async () => {
    const refused = await save({ deputy: { type: 'text', label: 'Deputy' } });
    expect(refused.status, JSON.stringify(refused.json)).toBe(409);
    expect(refused.json?.code).toBe('DESTRUCTIVE_CHANGE');
    expect(refused.json?.issues).toEqual([expect.objectContaining({
      code: 'field_removed',
      field: 'stand_in',
      message: expect.stringContaining("If 'deputy' is its new name, declare `renamedFrom: ['stand_in']` on that field"),
    })]);
  });

  it('a declared rename saves without `force`, and the record keeps its value', async () => {
    const saved = await save({ deputy: { type: 'text', label: 'Deputy', renamedFrom: ['stand_in'] } });
    expect(saved.status, JSON.stringify(saved.json)).toBe(200);
    expect(await record()).toMatchObject({ name: 'R-1', deputy: 'Lee' });
  });

  it('a declared rename that cannot be carried out still answers 409, with the reason', async () => {
    // Both keys get a column; the second save then claims the first for the other.
    const both = await save({ deputy: { type: 'text', label: 'Deputy' }, cover: { type: 'text', label: 'Cover' } });
    expect(both.status, JSON.stringify(both.json)).toBe(200);
    const refused = await save({ cover: { type: 'text', label: 'Cover', renamedFrom: ['deputy'] } });
    expect(refused.status, JSON.stringify(refused.json)).toBe(409);
    expect(refused.json?.issues).toEqual([expect.objectContaining({
      code: 'field_removed',
      field: 'deputy',
      message: expect.stringContaining('Its declared rename cannot be carried out:'),
    })]);
    expect(await record()).toMatchObject({ deputy: 'Lee' });
  });
});
