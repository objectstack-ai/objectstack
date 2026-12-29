/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45359 — the parts of a record page that show related records, and
 * when two answers for one list count as the same.
 */
import { describe, it, expect, vi } from 'vitest';
import { createRelatedReaders, sameRelatedRows, type RelatedReader } from '../relatedReaders.js';

describe('createRelatedReaders', () => {
  const part = (more: Partial<RelatedReader>): RelatedReader => ({ windows: () => [], readAgain: async () => [], ...more });

  it('answers the largest window a mounted part shows of a list, and 0 for none', () => {
    const readers = createRelatedReaders();
    readers.add(part({ windows: () => [{ object: 'task', field: 'account', top: 3 }] }));
    const remove = readers.add(part({ windows: () => [{ object: 'task', field: 'account', top: 50 }] }));
    expect(readers.windowOf('task', 'account')).toBe(50);
    expect(readers.windowOf('task', 'owner')).toBe(0);
    remove();
    expect(readers.windowOf('task', 'account')).toBe(3);
  });

  it('names each object that differs once, and a part whose read fails names none', async () => {
    const readers = createRelatedReaders();
    readers.add(part({ readAgain: async () => ['task', 'note'] }));
    readers.add(part({ readAgain: async () => ['task'] }));
    readers.add(part({ readAgain: vi.fn().mockRejectedValue(new Error('offline')) }));
    expect(await readers.readAgain()).toEqual(['task', 'note']);
  });
});

describe('sameRelatedRows', () => {
  const rows = [{ id: '1', name: 'Ada', account: 'A-1' }];

  it.each([
    ['the same rows', { rows: [{ ...rows[0] }] }, true],
    ['a field only one answer carries', { rows: [{ ...rows[0], email: 'ada@example.com' }] }, true],
    ['a reference one answer resolved', { rows: [{ ...rows[0], account: { id: 'A-1', name: 'Northwind' } }] }, true],
    ['another referenced record', { rows: [{ ...rows[0], account: { id: 'A-2', name: 'Contoso' } }] }, false],
    ['a changed value', { rows: [{ ...rows[0], name: 'Grace' }] }, false],
    ['an emptied value', { rows: [{ ...rows[0], name: null }] }, false],
    ['a row more', { rows: [...rows, { id: '2' }] }, false],
    ['another total', { rows, total: 2 }, false],
    ['a total one answer does not know', { rows, total: null }, true],
  ])('%s', (_what, read, same) => {
    expect(sameRelatedRows({ rows, total: 1 }, read)).toBe(same);
  });

  it('tells two orders of the same rows apart', () => {
    expect(sameRelatedRows({ rows: [{ id: '1' }, { id: '2' }] }, { rows: [{ id: '2' }, { id: '1' }] })).toBe(false);
  });
});
