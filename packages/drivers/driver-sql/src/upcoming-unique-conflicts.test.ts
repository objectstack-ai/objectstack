// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `upcomingUniqueConflicts`: which unique rules over a column the table does
 * not have yet the stored rows will break. Each answer is held against the
 * index the schema sync then builds or leaves off on the same database.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver } from './sql-driver.js';

const OBJECT = 'guest';
const text = (more: Record<string, unknown> = {}) => ({ type: 'text', ...more });
const BEFORE = { name: text(), phone: text() };

describe('upcomingUniqueConflicts (sqlite)', () => {
  let driver: SqlDriver;
  beforeEach(async () => {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    await driver.initObjects([{ name: OBJECT, fields: BEFORE }]);
  });
  afterEach(async () => { await driver.disconnect(); });

  const rows = async (...list: Array<Record<string, unknown>>) => { for (const row of list) await driver.create(OBJECT, row); };
  const ask = (rule: { fields?: Record<string, unknown>; indexes?: unknown[] }, fields: Record<string, unknown>) =>
    driver.upcomingUniqueConflicts({ name: OBJECT, ...rule }, { fields, indexes: rule.indexes ?? [] });
  const uniqueAfterSync = async (fields: Record<string, unknown>, indexes: unknown[] = []) => {
    await driver.initObjects([{ name: OBJECT, fields, indexes }]);
    const built = await driver.getKnex()(`sqlite_master`).where({ type: 'index', tbl_name: OBJECT }).select('sql');
    return built.some((row: { sql: string | null }) => /unique/i.test(row.sql ?? ''));
  };

  it('a default written into two rows repeats, and into one it does not', async () => {
    const grade = text({ unique: 'global', defaultValue: 'standard' });
    const fields = { ...BEFORE, grade };
    await rows({ name: 'A' });
    expect(await ask({ fields: { grade } }, fields)).toEqual([]);
    await rows({ name: 'B' });
    expect(await ask({ fields: { grade } }, fields)).toEqual([{ columns: ['grade'], uniqueConflict: { groups: 1, rows: 2, atLeast: false } }]);
    expect(await uniqueAfterSync(fields)).toBe(false);
  });

  it('a new column that stays empty breaks no rule, alone or in a longer key', async () => {
    const code = text({ unique: 'global' });
    const fields = { ...BEFORE, code };
    await rows({ name: 'A' }, { name: 'A' });
    const indexes = [{ fields: ['name', 'code'], unique: 'global' }];
    expect(await ask({ fields: { code }, indexes }, fields)).toEqual([]);
    expect(await uniqueAfterSync(fields, indexes)).toBe(true);
  });

  it('reads the columns beside a default: they can still tell two rows apart', async () => {
    const fields = { ...BEFORE, grade: text({ defaultValue: 'standard' }) };
    const indexes = [{ fields: ['name', 'grade'], unique: 'global' }];
    await rows({ name: 'A' }, { name: 'B' });
    expect(await ask({ indexes }, fields)).toEqual([]);
    await rows({ name: 'B' }, { name: 'B' });
    expect(await ask({ indexes }, fields)).toEqual([{ columns: ['name', 'grade'], uniqueConflict: { groups: 1, rows: 3, atLeast: false } }]);
  });

  it('a renamed column is read under its old name, and answered under the new one', async () => {
    const mobile = text({ unique: 'global', renamedFrom: ['phone'] });
    const fields = { name: text(), mobile };
    await rows({ name: 'A', phone: '1' }, { name: 'B', phone: '2' }, { name: 'C' }, { name: 'D' });
    expect(await ask({ fields: { mobile } }, fields)).toEqual([]);
    await rows({ name: 'E', phone: '1' });
    const found = await ask({ fields: { mobile } }, fields);
    expect(found).toEqual([{ columns: ['mobile'], uniqueConflict: { groups: 1, rows: 2, atLeast: false } }]);
  });

  it('asks nothing where every column exists, or the table does not', async () => {
    await rows({ name: 'A', phone: '1' }, { name: 'B', phone: '1' });
    const phone = text({ unique: 'global' });
    expect(await ask({ fields: { phone } }, { ...BEFORE, phone })).toEqual([]);
    expect(await driver.upcomingUniqueConflicts({ name: 'absent', fields: { phone } }, { fields: { phone } })).toEqual([]);
  });
});
