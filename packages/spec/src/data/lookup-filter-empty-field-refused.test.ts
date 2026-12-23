// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `lookupFilters` entry names the column it filters on. An empty or
 * whitespace-only `field` is no column: the picker sent it to the server and
 * got 400 `INVALID_FIELD` for every user, after a save that answered 200. The
 * entry schema is shared, so the refusal holds on each of its holders, a
 * field, an action param and a param of a page button's inline action, at the
 * entry's own `field`.
 *
 * A name that is written but unknown is lint's to judge
 * (`object-field-ref-unknown`), so it parses here.
 */

import { describe, expect, it } from 'vitest';
import { FieldSchema, LookupFilterEntrySchema } from './field.zod';
import { ObjectSchema } from './object.zod';
import { ActionParamSchema, InlineActionSchema } from '../ui/action.zod';

const entry = (field: unknown) => ({ field, operator: 'eq', value: '' });
const NAMED = { field: 'is_active', operator: 'eq', value: true };

const onField = (entries: unknown[]) => ({ type: 'lookup', label: 'Account', reference: 'crm_account', lookupFilters: entries });
const onParam = (entries: unknown[]) => ({ name: 'to', label: 'To', type: 'lookup', reference: 'crm_account', lookupFilters: entries });

const HOLDERS = [
  ['a lookup field', (entries: unknown[]) => FieldSchema.safeParse(onField(entries))],
  ['an action param', (entries: unknown[]) => ActionParamSchema.safeParse(onParam(entries))],
] as const;

describe.each(HOLDERS)('lookupFilters on %s: a blank `field` is refused', (_label, parse) => {
  it.each([['empty', ''], ['spaces', '  '], ['a tab and a newline', '\t\n']])('%s: one issue, at the entry\'s own `field`', (_l, blank) => {
    const result = parse([NAMED, entry(blank)]);
    expect(result.success).toBe(false);
    const issues = result.error!.issues;
    expect(issues.map((i) => i.path)).toEqual([['lookupFilters', 1, 'field']]);
    // The sentence says what is wrong; the remedy follows it.
    expect(issues[0].message.startsWith('This lookup filter names no field')).toBe(true);
  });

  it('a named entry parses and is kept as written', () => {
    const result = parse([NAMED, entry('nope_not_a_field')]);
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(result.data!.lookupFilters).toEqual([NAMED, entry('nope_not_a_field')]);
  });
});

describe('where the refusal points', () => {
  it('an object: the path names the lookup field, or the action and param, and the entry', () => {
    const result = ObjectSchema.safeParse({
      name: 'crm_deal',
      label: 'Deal',
      sharingModel: 'private',
      fields: { name: { type: 'text', label: 'Name' }, account: onField([entry('')]) },
      actions: [{
        name: 'crm_assign', label: 'Assign', type: 'api', target: '/api/v1/data/crm_deal', locations: ['record_page'],
        params: [onParam([entry('')])],
      }],
    });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => i.path.join('.')).sort()).toEqual([
      'actions.0.params.0.lookupFilters.0.field',
      'fields.account.lookupFilters.0.field',
    ]);
  });

  it('a page button\'s inline action: the path names the param and the entry', () => {
    const inline = (field: string) => InlineActionSchema.safeParse({
      type: 'api', target: '/api/v1/data/crm_deal', params: [onParam([NAMED, entry(field)])],
    });
    const result = inline('');
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => [i.path.join('.'), i.code])).toEqual([['params.0.lookupFilters.1.field', 'invalid_format']]);
    expect(inline('region').success).toBe(true);
  });

  it('a missing `field` keeps its own type refusal', () => {
    const result = LookupFilterEntrySchema.safeParse({ operator: 'eq', value: '' });
    expect(result.success).toBe(false);
    expect(result.error!.issues.map((i) => [i.path.join('.'), i.code])).toEqual([['field', 'invalid_type']]);
  });
});
