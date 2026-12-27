// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45343] The driver's half of the held `[schema-drift]` report
 * (`held-drift-report.ts`): what waits while a host holds it, and what does not.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DriftReportHold, HeldDriftTable } from './held-drift-report.js';
import { SqlDriver } from './index.js';

const HOLD_KEY = Symbol.for('objectstack.driverSql.heldDriftReport');
const slots = globalThis as unknown as Record<symbol, DriftReportHold | undefined>;

const deal = (fields: Record<string, unknown> = {}) => [{
  name: 'deal',
  fields: { title: { type: 'text', storage: { notNull: true } }, ...fields },
}];
const ORPHAN = 'deal.score: column exists in the database but not in metadata (orphaned)';

describe('the held drift report (#45343)', () => {
  let driver: SqlDriver;
  let lines: string[];

  beforeEach(async () => {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    lines = [];
    (driver as any).logger = { warn: vi.fn((line: string) => { lines.push(line); }), info: vi.fn() };
    // Two findings: `title` is nullable where NOT NULL is declared, and nothing declares `score`.
    await (driver as any).knex.schema.createTable('deal', (t: any) => {
      t.string('id').primary();
      t.timestamp('created_at');
      t.timestamp('updated_at');
      t.string('title');
      t.float('score');
    });
  });
  afterEach(async () => {
    delete slots[HOLD_KEY];
    await driver.disconnect();
  });

  /** The one table this driver holds. */
  const held = (hold: DriftReportHold): HeldDriftTable => {
    expect(hold.size).toBe(1);
    return [...hold.values()][0]!.get('deal')!;
  };

  it('with no hold open, both are reported by the sync, once', async () => {
    await driver.initObjects(deal());
    await driver.initObjects(deal());
    expect(lines).toHaveLength(2);
    expect(lines.filter((line) => line.includes(ORPHAN))).toHaveLength(1);
  });

  it('with a hold open, only what no declaration explains waits, and is reported once', async () => {
    const hold: DriftReportHold = slots[HOLD_KEY] = new Map();
    await driver.initObjects(deal());
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('deal.title');

    const table = held(hold);
    expect(table.entries.map((d) => d.op)).toEqual([{ type: 'drop_column', table: 'deal', column: 'score' }]);
    await table.report(table.entries);
    await table.report(table.entries);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain(`[schema-drift] ${ORPHAN} — "os migrate apply --allow-destructive" to drop it.`);
  });

  it('a later sync that declares the column leaves nothing to report', async () => {
    const hold: DriftReportHold = slots[HOLD_KEY] = new Map();
    await driver.initObjects(deal());
    await driver.initObjects(deal({ score: { type: 'number' } }));
    expect(held(hold).entries).toEqual([]);
  });

  it('the host can say an entry in its own words, and the sync then does not repeat it', async () => {
    const hold: DriftReportHold = slots[HOLD_KEY] = new Map();
    await driver.initObjects(deal());
    const table = held(hold);
    table.say(table.entries[0]!, 'deal.score: keep it.');
    table.say(table.entries[0]!, 'deal.score: keep it.');
    delete slots[HOLD_KEY];
    await driver.initObjects(deal());
    expect(lines.filter((line) => line.includes('deal.score'))).toEqual(['[schema-drift] deal.score: keep it.']);
  });
});
