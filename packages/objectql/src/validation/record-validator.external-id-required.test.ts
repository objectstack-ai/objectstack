// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46593] `required` on the `id` of an external object is held on a create:
 * the key of the remote table can be a value only the caller knows. Every other
 * `id` stays the platform's, whatever is declared.
 */

import { describe, expect, it } from 'vitest';
import { ValidationError, validateRecord, validateRecordInScope } from './record-validator.js';

type Schema = Parameters<typeof validateRecordInScope>[0];
const external = (id: Record<string, unknown> = { type: 'text', label: 'Order No', required: true }): Schema => ({
  name: 'orders', external: { remoteName: 'orders' }, fields: { id, title: { type: 'text' } },
}) as unknown as Schema;

/** The fields a write is refused for; `[]` where it is taken. */
function refused(schema: Schema, data: Record<string, unknown>, mode: 'insert' | 'update' = 'insert') {
  try {
    validateRecord(schema, data, mode);
    return [];
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    return error.fields.map(({ field, code, message }) => ({ field, code, message }));
  }
}

describe('[#46593] a create in an external object whose `id` is required', () => {
  it.each([['no id', {}], ['null', { id: null }], ['an empty text', { id: '' }], ['undefined', { id: undefined }]])('%s is refused by its label', (_, id) => {
    expect(refused(external(), { ...id, title: 'a' })).toEqual([{ field: 'id', code: 'required', message: expect.stringContaining('Order No') }]);
  });

  it.each([['A-1'], [7], [0]])('%j is a key', (id) => {
    expect(refused(external(), { id, title: 'a' })).toEqual([]);
  });

  it('an update is not asked for it', () => {
    expect(refused(external(), { title: 'b' }, 'update')).toEqual([]);
  });

  it('nor is the pass over the readonly fields alone, which runs beside the one that asks', () => {
    expect(() => validateRecordInScope(external(), { title: 'a' }, 'insert', 'only')).not.toThrow();
    expect(() => validateRecordInScope(external(), { title: 'a' }, 'insert', 'include')).toThrow(ValidationError);
  });
});

describe('[#46593] every other `id` stays as it was', () => {
  it.each<[string, Schema]>([
    ['an external object that does not declare it required', external({ type: 'text' })],
    ['one that declares it required and readonly', external({ type: 'text', required: true, readonly: true })],
    ['a managed object that declares it required', { name: 'orders', fields: { id: { type: 'text', required: true }, title: { type: 'text' } } } as unknown as Schema],
  ])('%s', (_, schema) => {
    expect(refused(schema, { title: 'a' })).toEqual([]);
  });
});
