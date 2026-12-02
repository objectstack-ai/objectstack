// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A list view `columns` array that MIXES field-name strings and column objects
 * is refused with a message that names the mix and the repair.
 *
 * ## The measured defect
 *
 * `columns` is `z.union([z.array(z.string()), z.array(ListColumnSchema)])`.
 * A mixed array fails both arms, and zod folds that into one `invalid_union`
 * whose own message is the bare `Invalid input`; the wire mapper drops such a
 * head and surfaces a branch instead, so an author saving
 * `['name', { field: 'amount' }]` through the stored-view door read
 * `config.columns.0 Invalid input: expected string, received object` — a
 * sentence that reads as if column objects were illegal. An AI author spent a
 * round on it each time.
 *
 * ## What this file pins
 *
 * 1. The accept set did NOT move: all-names and all-objects arrays parse, and
 *    a mix in either order is still refused.
 * 2. A mix in either order answers the union's own sentence at `columns`,
 *    naming `columns` and the object spelling a plain name repairs to.
 * 3. The stored-view write door (`ViewMetadataSchema`, path `config.columns`)
 *    and the wire mapper both carry that sentence first.
 * 4. Cost direction: a failure that is NOT a mix keeps zod's default message.
 */

import { describe, expect, it } from 'vitest';
import { zodIssuesToFields } from '../api/zod-issues-to-fields';
import { ListViewSchema, ViewMetadataSchema } from './view.zod';

const ZOD_BARE = 'Invalid input';

/** The subjects the mix sentence must name: the key and the repair spelling. */
const NAMES_THE_MIX = /`columns` mixes field-name strings and column objects/;
const NAMES_THE_REPAIR = /\{ field: 'name' \}/;

const listView = (columns: unknown) => ({ type: 'grid', columns });

const STORED = {
  name: 'crm_lead.pipeline',
  object: 'crm_lead',
  viewKind: 'list' as const,
  label: 'Pipeline',
};
const storedView = (columns: unknown) => ({
  ...STORED,
  config: { type: 'grid', data: { provider: 'object', object: 'crm_lead' }, columns },
});

const MIXES: ReadonlyArray<readonly [string, unknown[]]> = [
  ['a name first', ['name', { field: 'amount', width: 120 }]],
  ['an object first', [{ field: 'amount', width: 120 }, 'name']],
  ['a name between objects', [{ field: 'amount' }, 'name', { field: 'stage' }]],
];

describe('list view `columns`: the accept set is unchanged', () => {
  it('all field names parse', () => {
    expect(ListViewSchema.safeParse(listView(['name', 'amount'])).success).toBe(true);
  });

  it('all column objects parse', () => {
    expect(ListViewSchema.safeParse(listView([{ field: 'name' }, { field: 'amount', width: 120 }])).success).toBe(true);
  });

  it.each(MIXES)('a mix with %s is still refused', (_label, columns) => {
    expect(ListViewSchema.safeParse(listView(columns)).success).toBe(false);
  });
});

describe('list view `columns`: a mix is refused with a sentence naming it', () => {
  it.each(MIXES)('a mix with %s answers the union head at `columns`', (_label, columns) => {
    const r = ListViewSchema.safeParse(listView(columns));
    expect(r.success).toBe(false);
    if (r.success) return;
    const head = r.error.issues.find((issue) => issue.path.join('.') === 'columns');
    expect(head, JSON.stringify(r.error.issues)).toBeDefined();
    expect(head!.code).toBe('invalid_union');
    expect(head!.message).toMatch(NAMES_THE_MIX);
    expect(head!.message).toMatch(NAMES_THE_REPAIR);
  });

  it('the stored-view write door carries the sentence at `config.columns`', () => {
    const r = ViewMetadataSchema.safeParse(storedView(['name', { field: 'amount' }]));
    expect(r.success).toBe(false);
    if (r.success) return;
    const flat = JSON.stringify(r.error.issues);
    expect(flat).toMatch(NAMES_THE_MIX);
    // CONTROL: the same item with one spelling is accepted by the same door.
    expect(ViewMetadataSchema.safeParse(storedView(['name', 'amount'])).success).toBe(true);
    expect(ViewMetadataSchema.safeParse(storedView([{ field: 'name' }, { field: 'amount' }])).success).toBe(true);
  });

  it('the wire mapper puts the sentence first, on the `config.columns` field', () => {
    const body = storedView(['name', { field: 'amount' }]);
    const r = ViewMetadataSchema.safeParse(body);
    expect(r.success).toBe(false);
    if (r.success) return;
    const fields = zodIssuesToFields(r.error.issues, body);
    const mix = fields.find((entry) => NAMES_THE_MIX.test(entry.message));
    expect(mix, JSON.stringify(fields)).toBeDefined();
    expect(mix!.field).toBe('config.columns');
    // Nothing located deeper than the mix sentence precedes it.
    expect(fields.indexOf(mix!)).toBe(fields.findIndex((entry) => entry.field.startsWith('config.columns')));
  });
});

describe('list view `columns`: a failure that is not a mix keeps zod\'s message', () => {
  it.each<readonly [string, unknown]>([
    ['a non-string, non-object entry', [1, 2]],
    ['names beside a number', ['name', 3]],
    ['an object beside a nested array', [{ field: 'name' }, ['amount']]],
  ])('%s', (_label, columns) => {
    const r = ListViewSchema.safeParse(listView(columns));
    expect(r.success).toBe(false);
    if (r.success) return;
    const head = r.error.issues.find((issue) => issue.path.join('.') === 'columns');
    expect(head, JSON.stringify(r.error.issues)).toBeDefined();
    expect(head!.message).toBe(ZOD_BARE);
  });

  it('a mix whose object entry is itself malformed still names the mix', () => {
    // The mix is the first thing to repair; the malformed entry's own refusal
    // is the next round's, once the array has one spelling.
    const r = ListViewSchema.safeParse(listView(['name', { width: 120 }]));
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(JSON.stringify(r.error.issues)).toMatch(NAMES_THE_MIX);
  });
});
