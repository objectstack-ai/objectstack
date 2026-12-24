// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44379] Which rows the loader makes an id for, and what it asks once their
 * batch has failed. The loads themselves are in
 * `packages/objectql/src/seed-refused-batch-once.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { SeedBatchIds } from './seed-batch-ids.js';

const THING = { fields: { name: { type: 'text' } } };
const batchOf = (...records: Array<Record<string, unknown>>) => records.map((record) => ({ record }));

describe('SeedBatchIds', () => {
  it('gives each row of a batch an id in the drivers\' form, on a copy of the record', () => {
    const records = [{ name: 'A' }, { name: 'B', id: null }, { name: 'C', id: 'mine' }];
    const batch = batchOf(...records);
    const ids = new SeedBatchIds(THING, batch, async () => []);

    const made = batch.map((entry) => entry.record.id);
    expect(made).toEqual([expect.stringMatching(/^[A-Za-z0-9_-]{16}$/), expect.stringMatching(/^[A-Za-z0-9_-]{16}$/), 'mine']);
    expect(made[0]).not.toBe(made[1]);
    expect(made.map((id) => ids.has(id))).toEqual([true, true, false]);
    expect(records).toEqual([{ name: 'A' }, { name: 'B', id: null }, { name: 'C', id: 'mine' }]);
  });

  it.each([
    ['a table of another system', { ...THING, external: { remoteName: 'things' } }, 2],
    ['an object with an id field of its own', { fields: { ...THING.fields, id: { type: 'text' } } }, 2],
    ['an object no definition describes', undefined, 2],
    ['a batch of one', THING, 1],
  ])('%s: the records are left as they are', async (_n, definition, length) => {
    const read = vi.fn(async () => []);
    const batch = batchOf(...[{ name: 'A' }, { name: 'B' }].slice(0, length));
    const ids = new SeedBatchIds(definition, batch, read);

    expect(batch.map((entry) => Object.keys(entry.record))).toEqual(batch.map(() => ['name']));
    expect(await ids.stored(batch[0]!.record, false)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });

  it('asks once for the whole batch, and again for one row whose own insert lost its answer', async () => {
    const batch = batchOf({ name: 'A' }, { name: 'B' }, { name: 'C' });
    const read = vi.fn(async (wanted: string[]) => batch.map((entry) => entry.record).filter((row) => row.name !== 'B' && wanted.includes(String(row.id))));
    const ids = new SeedBatchIds(THING, batch, read);
    const [a, b, c] = batch.map((entry) => entry.record) as [Record<string, unknown>, Record<string, unknown>, Record<string, unknown>];

    expect(await Promise.all([ids.stored(a, false), ids.stored(b, false), ids.stored(c, false)])).toEqual([a, undefined, c]);
    expect(read.mock.calls).toEqual([[[a.id, b.id, c.id]]]);
    expect(await ids.stored(b, true)).toBeUndefined();
    expect(read).toHaveBeenLastCalledWith([b.id]);
    expect(ids.found).toBe(2);
  });
});
