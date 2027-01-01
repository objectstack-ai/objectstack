/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47369 — what a delete confirmation says of the references the
 * delete clears: the served list carried on the schema, the counts asked when
 * the question is asked, and the sentences they become.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordDelete } from '../../actions/recordDelete';
import { attachClearedReferences, describeDeleteClears, readClearedReferences, type DeleteClears } from '../cleared-references';

const CONTACT = { object: 'contact', field: 'account' };
const DEAL = { object: 'deal', field: 'accounts' };
const SCHEMAS: Record<string, unknown> = {
  contact: { name: 'contact', label: 'Contact', fields: { account: { type: 'lookup', reference: 'account', label: 'Company' } } },
  deal: { name: 'deal', label: 'Deal', fields: { accounts: { type: 'lookup', reference: 'account', multiple: true, label: 'Parties' } } },
};

/** A data source that answers `totals` per object, or runs what stands there. */
function sourceOf(totals: Record<string, unknown>) {
  return {
    getObjectSchema: vi.fn(async (name: string) => SCHEMAS[name]),
    find: vi.fn(async (name: string, _params: unknown) => {
      const total = totals[name];
      if (typeof total === 'function') return total();
      return { data: total === 0 ? [] : [{ id: 'x' }], total, hasMore: Number(total) > 1 };
    }),
  };
}
const labels = {
  objectLabelOf: (name: string, schema: unknown) => (schema as { label?: string } | undefined)?.label ?? name,
  fieldLabelOf: (_object: string, _field: string, fallback: string) => fallback,
};
const describeFor = (dataSource: ReturnType<typeof sourceOf>, served: unknown, recordId?: unknown) =>
  describeDeleteClears({ dataSource, objectSchema: attachClearedReferences({}, served), recordId, ...labels });

afterEach(() => {
  vi.useRealTimers();
});

describe('attachClearedReferences / readClearedReferences', () => {
  it('carries the served list off the enumerable keys, empty apart from absent', () => {
    const schema = attachClearedReferences({ name: 'account' }, [CONTACT]);
    expect(readClearedReferences(schema)).toEqual([CONTACT]);
    expect(JSON.stringify(schema)).toBe('{"name":"account"}');
    expect(readClearedReferences(attachClearedReferences({}, []))).toEqual([]);
    expect(readClearedReferences(attachClearedReferences({}, undefined))).toBeUndefined();
    expect(readClearedReferences(attachClearedReferences({}, [CONTACT, null, { object: 'x' }, 'y']))).toEqual([CONTACT]);
  });
});

describe('describeDeleteClears', () => {
  it('one record: each reference by label with the total the list door answers', async () => {
    const ds = sourceOf({ contact: 12, deal: 3 });
    expect(await describeFor(ds, [CONTACT, DEAL], 'a1')).toEqual([
      { object: 'Contact', field: 'Company', total: 12 },
      { object: 'Deal', field: 'Parties', total: 3 },
    ]);
    // Equality on a single-value field, membership on a multi-value one.
    expect(ds.find.mock.calls.map(([name, params]) => [name, (params as { $filter: unknown }).$filter])).toEqual([
      ['contact', { account: 'a1' }],
      ['deal', { accounts: { $contains: 'a1' } }],
    ]);
  });

  it('leaves out a reference no visible record holds, and says nothing when none does', async () => {
    expect(await describeFor(sourceOf({ contact: 0, deal: 3 }), [CONTACT, DEAL], 'a1')).toEqual([
      { object: 'Deal', field: 'Parties', total: 3 },
    ]);
    expect(await describeFor(sourceOf({ contact: 0 }), [CONTACT], 'a1')).toBeUndefined();
  });

  it('a count that fails, or answers only that there are more, leaves the number out', async () => {
    const failed = sourceOf({ contact: () => Promise.reject(new Error('403')) });
    expect(await describeFor(failed, [CONTACT], 'a1')).toEqual([{ object: 'Contact', field: 'Company' }]);
    const pageLength = sourceOf({ contact: () => ({ data: [{ id: 'x' }], total: 1, hasMore: true }) });
    expect(await describeFor(pageLength, [CONTACT], 'a1')).toEqual([{ object: 'Contact', field: 'Company' }]);
  });

  it('a count that never answers does not hold the question back', async () => {
    vi.useFakeTimers();
    const asked = describeFor(sourceOf({ contact: () => new Promise(() => {}) }), [CONTACT], 'a1');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await asked).toEqual([{ object: 'Contact', field: 'Company' }]);
  });

  it('counts nothing where the field\'s definition cannot be read', async () => {
    const ds = sourceOf({ secret: 5 });
    expect(await describeFor(ds, [{ object: 'secret', field: 'account' }], 'a1')).toEqual([{ object: 'secret', field: 'account' }]);
    expect(ds.find).not.toHaveBeenCalled();
  });

  it('a batch names the references and counts nothing', async () => {
    const ds = sourceOf({ contact: 12 });
    expect(await describeFor(ds, [CONTACT])).toEqual([{ object: 'Contact', field: 'Company' }]);
    expect(ds.find).not.toHaveBeenCalled();
  });

  it('eight references are listed; nine are not, and nothing is read for them', async () => {
    const refs = (n: number) => Array.from({ length: n }, (_, i) => ({ object: `o${i}`, field: 'account' }));
    expect(await describeFor(sourceOf({}), refs(8), 'a1')).toHaveLength(8);
    const ds = sourceOf({});
    expect(await describeFor(ds, refs(9), 'a1')).toBe('many');
    expect(ds.getObjectSchema).not.toHaveBeenCalled();
    expect(ds.find).not.toHaveBeenCalled();
  });

  it('no served list, or an empty one, says nothing', async () => {
    for (const served of [undefined, []]) expect(await describeFor(sourceOf({}), served, 'a1')).toBeUndefined();
  });
});

describe('recordDelete.confirmCopy says what the delete clears', () => {
  const t = (key: string, vars?: Record<string, unknown>) => (vars ? `${key}${JSON.stringify(vars)}` : key);
  const deps = { objectName: 'account', t, label: 'Company' };
  const one = (clears?: DeleteClears) => recordDelete.confirmCopy({ ...deps, clears }, { record: { id: 'a1' } }).message;
  const batch = (clears?: DeleteClears) => recordDelete.confirmCopy({ ...deps, clears }, { count: 2 }).message;
  const Q = 'objectActions.deleteConfirmQuestion';
  const BATCH_Q = 'console.objectView.bulkDeleteQuestion{"count":2}';

  it('one record: each entry, and whose records are counted only when one is', () => {
    const counted = t('objectActions.deleteClearsEntryCounted', { object: 'Contact', field: 'Company', total: 12 });
    const bare = t('objectActions.deleteClearsEntry', { object: 'Deal', field: 'Parties' });
    expect(one([{ object: 'Contact', field: 'Company', total: 12 }, { object: 'Deal', field: 'Parties' }])).toBe(
      `${Q} ${t('objectActions.deleteClears', { references: `${counted}, ${bare}` })} objectActions.deleteClearsCountNote`,
    );
    expect(one([{ object: 'Deal', field: 'Parties' }])).toBe(`${Q} ${t('objectActions.deleteClears', { references: bare })}`);
  });

  it('a batch: each object once', () => {
    expect(batch([{ object: 'Contact', field: 'Company' }, { object: 'Contact', field: 'Payer' }, { object: 'Deal', field: 'Parties' }]))
      .toBe(`${BATCH_Q} ${t('objectActions.bulkDeleteClears', { objects: 'Contact, Deal' })}`);
  });

  it('too many to list: one sentence for both; none: the question alone', () => {
    expect(one('many')).toBe(`${Q} objectActions.deleteClearsMany`);
    expect(batch('many')).toBe(`${BATCH_Q} objectActions.deleteClearsMany`);
    expect(one(undefined)).toBe(Q);
  });

  it('follows what the delete also deletes', () => {
    expect(recordDelete.confirmCopy({ ...deps, cascadeLabels: ['Note'], clears: 'many' }, { record: { id: 'a1' } }).message)
      .toBe(`${Q} ${t('objectActions.deleteCascade', { objects: 'Note' })} objectActions.deleteClearsMany`);
  });
});
