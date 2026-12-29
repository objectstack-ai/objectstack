/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * A chart bound to an object names a lookup's groups by the related record's
 * title (objectstack#43621): the lookup's own `displayField`, then the related
 * object's `nameField`, which may be a formula, then the ladder every other
 * surface uses. The names are read in chunks, because the ids travel in the
 * request's address and the server refuses a long one (HTTP 431).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveGroupByLabels } from './ObjectChart';

const ACTIVITY = { name: 'activity', fields: { contact: { type: 'lookup', reference: 'contact' } } };

/** As app-crm's contact: a formula title and no `name`, `title` or `label`. */
const CONTACT = {
  name: 'contact',
  nameField: 'full_name',
  fields: {
    queue: { type: 'text', system: true },
    email: { type: 'email' },
    first_name: { type: 'text' },
    full_name: { type: 'formula', returnType: 'text' },
  },
};

type FindParams = { $filter: { id: { $in: string[] } }; $top: number };

/** Answers the records it holds among the ids asked for, as the server does. */
function source(records: Array<Record<string, unknown>>, definition: () => Promise<unknown> = async () => CONTACT) {
  const find = vi.fn(async (_object: string, params: FindParams) => {
    const data = records.filter((r) => params.$filter.id.$in.includes(r.id as string));
    return { data, total: data.length };
  });
  return { find, getObjectSchema: vi.fn(definition) };
}

const contactsOf = (rows: Array<Record<string, unknown>>) => rows.map((r) => r.contact);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('resolveGroupByLabels — a lookup group is named by the related record\'s title', () => {
  const ADA = { id: 'c1', email: 'ada@acme.example', first_name: 'Ada', full_name: 'Ada Lovelace', queue: null };

  it('reads a formula title off the record, and keeps the stored id for a click', async () => {
    const out = await resolveGroupByLabels([{ contact: 'c1', n: 2 }], 'contact', ACTIVITY, source([ADA]));
    expect(out).toEqual([{ contact: 'Ada Lovelace', n: 2, __raw_contact: 'c1' }]);
  });

  it('takes the declared nameField over a `name` field', async () => {
    const ds = source([{ id: 'c1', name: 'internal', code: 'C-001' }], async () => ({
      nameField: 'code',
      fields: { name: { type: 'text' }, code: { type: 'text' } },
    }));
    expect(contactsOf(await resolveGroupByLabels([{ contact: 'c1' }], 'contact', ACTIVITY, ds))).toEqual(['C-001']);
  });

  it('takes the lookup\'s own displayField over the related object\'s title', async () => {
    const schema = { fields: { contact: { ...ACTIVITY.fields.contact, displayField: 'email' } } };
    expect(contactsOf(await resolveGroupByLabels([{ contact: 'c1' }], 'contact', schema, source([ADA]))))
      .toEqual(['ada@acme.example']);
  });

  it('keeps the id of a record that is gone or that nothing names', async () => {
    const ds = source([{ id: 'c2', first_name: null, full_name: '' }]);
    expect(contactsOf(await resolveGroupByLabels([{ contact: 'c2' }, { contact: 'gone' }], 'contact', ACTIVITY, ds)))
      .toEqual(['c2', 'gone']);
  });

  it('still names the groups when the related object\'s definition cannot be read', async () => {
    const ds = source([{ id: 'c1', name: 'Acme' }], async () => {
      throw new Error('403');
    });
    expect(contactsOf(await resolveGroupByLabels([{ contact: 'c1' }], 'contact', ACTIVITY, ds))).toEqual(['Acme']);
  });
});

describe('resolveGroupByLabels — many groups', () => {
  const N = 450;
  const rows = Array.from({ length: N }, (_, i) => ({ contact: `c${i}` }));
  const records = rows.map(({ contact }, i) => ({ id: contact, full_name: `Person ${i}` }));

  it('names every group, asking for no more than 200 records at once', async () => {
    const ds = source(records);
    const out = await resolveGroupByLabels(rows, 'contact', ACTIVITY, ds);
    expect(contactsOf(out)).toEqual(records.map((r) => r.full_name));
    expect(ds.find.mock.calls.map(([, params]) => [params.$filter.id.$in.length, params.$top]))
      .toEqual([[200, 200], [200, 200], [50, 50]]);
    expect(ds.getObjectSchema).toHaveBeenCalledTimes(1);
  });

  it('keeps the names the other reads brought back when one fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ds = source(records);
    ds.find.mockRejectedValueOnce(new Error('503'));
    const labels = contactsOf(await resolveGroupByLabels(rows, 'contact', ACTIVITY, ds));
    expect(labels[0]).toBe('c0');
    expect(labels[199]).toBe('c199');
    expect(labels[200]).toBe('Person 200');
    expect(labels[N - 1]).toBe(`Person ${N - 1}`);
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
