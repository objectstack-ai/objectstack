// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/** [#43090] What the section says when it could not look, and which database an index is in. */

import { describe, expect, it } from 'vitest';
import {
  collectUndeclaredUniqueIndexes,
  renderUndeclaredUniqueIndexes,
  undeclaredUniqueIndexCount,
} from './undeclared-unique-indexes.js';

const index = (indexName: string, dropStatement: string | null = `DROP INDEX "${indexName}";`) =>
  ({ table: 't', indexName, columns: ['a'], definition: 'UNIQUE (a)', dropStatement });
const mirrored = { servedBoot: { mirrored: true as const } };
const collect = (over: Partial<Parameters<typeof collectUndeclaredUniqueIndexes<string>>[0]> = {}) =>
  collectUndeclaredUniqueIndexes<string>({
    drivers: ['primary', 'sibling'],
    databaseOf: (d) => `${d}.db`,
    composition: mirrored,
    read: async (d) => [index(`${d}_ux`)],
    ...over,
  });

describe('collectUndeclaredUniqueIndexes', () => {
  it('reads every driver, and names the database of an index that is not in the primary', async () => {
    const report = await collect();
    expect(report).toEqual({ status: 'read', indexes: [index('primary_ux'), { ...index('sibling_ux'), database: 'sibling.db' }] });
    expect(undeclaredUniqueIndexCount(report)).toBe(2);
    expect(renderUndeclaredUniqueIndexes(report).join('\n')).toContain('• sibling.db: t [sibling_ux] UNIQUE (a)');
  });

  it.each([
    ['one database cannot be read', { read: async (d: string) => { if (d === 'sibling') throw new Error('gone'); return []; } }, 'sibling.db: the index read failed: gone'],
    ['the plan composed only part of the deployment', { composition: { servedBoot: { mirrored: false as const, reason: 'not-composed' as const } } }, 'did not compose'],
    ['there is no driver', { drivers: [] }, 'no SQL driver'],
  ])('says it did not look when %s, never that there is none', async (_when, over, detail) => {
    const report = await collect(over);
    expect(report).toEqual({ status: 'unreadable', detail: expect.stringContaining(detail) });
    expect(undeclaredUniqueIndexCount(report)).toBe(0);
    expect(renderUndeclaredUniqueIndexes(report)).toEqual([expect.stringContaining('did not run')]);
  });
});

describe('renderUndeclaredUniqueIndexes', () => {
  it('prints nothing when it read and found none', () => {
    expect(renderUndeclaredUniqueIndexes({ status: 'read', indexes: [] })).toEqual([]);
  });

  it('says so when no single statement removes one', () => {
    const lines = renderUndeclaredUniqueIndexes({ status: 'read', indexes: [index('auto', null)] });
    expect(lines.join('\n')).toContain('no single statement removes it');
  });
});
