// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41614 follow-ups, contract review N5–N7 on PR #41663] What the request-level
 * half of a `matchFields` upsert (`planMatchFieldsUpsert`) reads off the
 * object's declaration, and what it does when there is none:
 *
 *  - N5: a key set is unique only by what the object DECLARES (`unique` on the
 *    field, or a unique index over exactly those fields). `FieldSchema` has no
 *    `primaryKey` key, so a hand-set `primaryKey: true` proves nothing, and a
 *    key naming `id` is refused with the by-id upsert as its remedy — a row is
 *    matched by its id without `matchFields`.
 *  - N6: no declaration to read (an engine with no registry) means nothing can
 *    be judged unique, so `matchFields` is refused rather than let through.
 *  - N7: a key naming a field that holds a list or a structured value gets the
 *    import's refusal (`multiValueMatchKeyRefusal`) whether or not the field
 *    is declared unique.
 *
 * Every refusal is `400 INVALID_REQUEST`, thrown before any row is read.
 */

import { describe, it, expect } from 'vitest';
import { multiValueMatchKeyRefusal } from '@objectstack/core';
import { planMatchFieldsUpsert } from './protocol-batch-upsert-match.js';

const OBJECT = 'qa_invoice';

const DECLARATION = {
  name: OBJECT,
  fields: {
    id: { name: 'id', type: 'text', primaryKey: true },
    erp_ref: { name: 'erp_ref', type: 'text', unique: true },
    legacy_no: { name: 'legacy_no', type: 'text', primaryKey: true },
    tags: { name: 'tags', type: 'multiselect', options: [{ label: 'A', value: 'a' }] },
    unique_tags: { name: 'unique_tags', type: 'multiselect', unique: true, options: [{ label: 'A', value: 'a' }] },
  },
};

const plan = (matchFields: string[] | string[][], ...declaration: [unknown?]) =>
  planMatchFieldsUpsert({
    object: OBJECT,
    operation: 'upsert',
    matchFields,
    records: [{ data: { erp_ref: 'ERP-1' } }],
    // An explicit `undefined` is "no declaration", not "the default one".
    batchSchema: declaration.length > 0 ? declaration[0] : DECLARATION,
  });

describe('[#41614 N5] a match key is unique only by what the object declares', () => {
  it('control: a field declared unique is a match key', () => {
    expect(plan(['erp_ref'])?.keySets).toEqual([['erp_ref']]);
  });

  it('a field carrying a hand-set `primaryKey: true` but no `unique` is refused as not declared unique', () => {
    expect(() => plan(['legacy_no'])).toThrow(expect.objectContaining({
      code: 'INVALID_REQUEST', status: 400, message: expect.stringContaining('not declared unique'),
    }));
  });

  it('a key naming `id` is refused before any row, pointing at the by-id upsert', () => {
    for (const matchFields of [['id'], [['erp_ref'], ['id']], ['id', 'erp_ref']]) {
      expect(() => plan(matchFields)).toThrow(expect.objectContaining({
        code: 'INVALID_REQUEST', status: 400, message: expect.stringContaining('without matchFields'),
      }));
    }
  });

  it('a key naming `id` is refused the same way when the declaration does not list `id`', () => {
    const { id: _id, ...fields } = DECLARATION.fields;
    expect(() => plan(['id'], { ...DECLARATION, fields })).toThrow(expect.objectContaining({
      code: 'INVALID_REQUEST', status: 400, message: expect.stringContaining('without matchFields'),
    }));
  });
});

describe("[ADR-0120, note of 2026-12-27] `unique: 'company'` does not say which record is meant", () => {
  const declaration = (indexes: unknown[] = [], unique: unknown = 'company') => ({
    name: OBJECT,
    fields: {
      erp_ref: { name: 'erp_ref', type: 'text', unique },
      series: { name: 'series', type: 'text' },
      owning_company_id: { name: 'owning_company_id', type: 'lookup', reference: 'sys_business_unit' },
    },
    indexes,
  });
  const refused = expect.objectContaining({ code: 'INVALID_REQUEST', status: 400, message: expect.stringContaining("`unique: 'company'` is not enough") });

  it('refuses a field, and an index over the same fields, each company may hold the value of', () => {
    expect(() => plan(['erp_ref'], declaration())).toThrow(refused);
    expect(() => plan([['series', 'erp_ref']], declaration([{ fields: ['series', 'erp_ref'], unique: 'company' }], false))).toThrow(refused);
  });

  it('takes an index that lists the company column: the row then names the company itself', () => {
    const keys = [['owning_company_id', 'series']];
    expect(plan(keys, declaration([{ fields: ['owning_company_id', 'series'], unique: 'company' }], false))?.keySets).toEqual(keys);
  });

  it('control: the same field unique per organization is a match key', () => {
    expect(plan(['erp_ref'], declaration([], 'organization'))?.keySets).toEqual([['erp_ref']]);
  });
});

describe('[#41614 N6] no declaration to read: matchFields is refused, not waved through', () => {
  it.each([
    ['no declaration at all', undefined],
    ['a declaration with no field map', { name: OBJECT }],
  ])('%s', (_label, batchSchema) => {
    expect(() => plan(['erp_ref'], batchSchema)).toThrow(expect.objectContaining({ code: 'INVALID_REQUEST', status: 400 }));
  });

  it('control: without matchFields the plan is absent and nothing is judged', () => {
    expect(planMatchFieldsUpsert({
      object: OBJECT, operation: 'upsert', matchFields: undefined, records: [{ id: 'r1', data: {} }], batchSchema: undefined,
    })).toBeUndefined();
  });
});

describe('[#41614 N7] a list or structured key field gets the import\'s refusal, unique or not', () => {
  const metaMap = new Map(Object.entries(DECLARATION.fields).map(([name, def]) => [name, { type: def.type }]));

  it.each([['tags'], ['unique_tags']])('%s', (field) => {
    const expected = multiValueMatchKeyRefusal([field], metaMap)!.message;
    expect(() => plan([field])).toThrow(expect.objectContaining({ code: 'INVALID_REQUEST', status: 400, message: expected }));
  });
});
