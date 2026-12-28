// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44073] The position assignment's key took its business unit in:
 * `sys_user_position`'s `(user_id, position, organization_id)` became `(user_id,
 * position, business_unit_id, organization_id)`. The grant key's case
 * (`sql-driver-widened-grant-key.test.ts`) on the assignment table, over a real
 * SQLite database an earlier release built:
 *
 *  - before `metadata-protocol`'s guard over the assignments without a unit stands,
 *    the old key is KEPT, so a second unit is still refused;
 *  - once it stands, the plan is one SAFE replace, applied without
 *    `allowDestructive`, and the rows answer: one position in two units admitted,
 *    one unit twice and a second assignment without a unit refused.
 *
 * The live cells (PostgreSQL, MySQL) run the same upgrade over a real server with
 * the statement `metadata-protocol` runs there.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SqlDriver } from './index.js';
import { MYSQL_CELL, PG_CELL, declareDialectCell } from './live-dialect-matrix.testkit.js';
import { buildIndexName } from './schema-drift.js';

const ASSIGNMENTS = 'sys_user_position';
const GUARD_NAME = 'uniq_sys_user_position_unitless';
const OLD_KEY = ['user_id', 'position', 'organization_id'];
const NEW_KEY = ['user_id', 'position', 'business_unit_id', 'organization_id'];
/** metadata-protocol's `USER_POSITION_OLD_KEY_INDEX_NAME`, verbatim. */
const OLD_KEY_NAME = 'uniq_sys_user_position_user_id_position_organization_id';
/** `buildUserPositionUnitlessIndexSql(undefined)` in metadata-protocol, verbatim. */
const GUARD_SQL =
  `CREATE UNIQUE INDEX IF NOT EXISTS ${GUARD_NAME} ON ${ASSIGNMENTS} (user_id, position, organization_id) ` +
  'WHERE business_unit_id IS NULL';
/** `buildUserPositionUnitlessIndexSql('mysql2')` in metadata-protocol, verbatim. */
const MYSQL_GUARD_SQL =
  `CREATE UNIQUE INDEX ${GUARD_NAME} ON ${ASSIGNMENTS} ((CASE WHEN business_unit_id IS NULL THEN ` +
  'unhex(sha2(concat(user_id, 0x1f, position, 0x1f, organization_id), 256)) END))';

const assignments = (key: string[]) => [{
  name: ASSIGNMENTS,
  fields: {
    // As plugin-security declares them: lookups, and the position's own width.
    user_id: { type: 'lookup', reference: 'sys_user', required: true },
    position: { type: 'text', required: true, maxLength: 100 },
    business_unit_id: { type: 'lookup', reference: 'sys_business_unit' },
    organization_id: { type: 'lookup', reference: 'sys_organization' },
  },
  indexes: [{ fields: key, unique: 'global' as const }],
}] as any;

/** What the assignment table of one driver answers. */
function rig(driver: SqlDriver) {
  (driver as any).logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() };
  return {
    drift: async () => ((await driver.detectManagedDrift()) as any[]).filter((e) => e.table === ASSIGNMENTS),
    lands: async (id: string, unit: string | null): Promise<boolean> => {
      try {
        await (driver as any).knex(ASSIGNMENTS).insert({ id, user_id: 'u1', position: 'manager', business_unit_id: unit, organization_id: 'org_1' });
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** From the guard standing to the widened key alone, and what the rows then answer. */
async function retiresTheOldKey(driver: SqlDriver): Promise<void> {
  const { drift, lands } = rig(driver);
  const plan = await drift();
  expect(plan.map((e) => [e.op.type, e.category])).toEqual([['replace_unique_index', 'safe']]);
  expect(plan[0].op).toMatchObject({ dropIndexNames: [OLD_KEY_NAME] });
  const { applied, skipped } = await driver.applyMigrationEntries(plan);
  expect([applied.length, skipped]).toEqual([1, []]);
  expect(await drift()).toEqual([]);

  expect(await lands('e1', 'east')).toBe(true);
  expect(await lands('s1', 'south')).toBe(true);
  expect(await lands('e2', 'east')).toBe(false);
  expect(await lands('n1', null)).toBe(true);
  expect(await lands('n2', null)).toBe(false);

  // A second boot of this release leaves everything as it is.
  await driver.initObjects(assignments(NEW_KEY));
  expect(await drift()).toEqual([]);
}

describe('the assignment key widened by its unit — a real SQLite database', () => {
  let driver: SqlDriver | undefined;
  afterEach(async () => {
    await driver?.disconnect();
    driver = undefined;
  });

  /** The database an earlier release built, booted by this release's declaration. */
  async function upgraded(): Promise<SqlDriver> {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    rig(driver);
    await driver.initObjects(assignments(OLD_KEY));
    await driver.initObjects(assignments(NEW_KEY));
    return driver;
  }

  it("the old key's name is the one metadata-protocol builds where its guard has no form", () => {
    expect(buildIndexName(ASSIGNMENTS, OLD_KEY, true)).toBe(OLD_KEY_NAME);
  });

  it('without the guard the old key is KEPT: no replace, no orphan drop, and a second unit is still refused', async () => {
    const { drift, lands } = rig(await upgraded());
    expect(await drift()).toEqual([]);
    expect(await lands('e1', 'east')).toBe(true);
    expect(await lands('s1', 'south')).toBe(false);
    expect(await lands('n1', null)).toBe(false);
  });

  it('with the guard: one SAFE replace, applied without allowDestructive', async () => {
    await upgraded();
    await (driver as any).knex.raw(GUARD_SQL);
    await retiresTheOldKey(driver!);
  });
});

for (const cell of [PG_CELL, MYSQL_CELL]) {
  declareDialectCell(cell, 'assignment key widened by its unit (#44073)', (c) => {
    describe(`the assignment key widened by its unit on ${c.label}`, () => {
      let live: SqlDriver | undefined;
      afterEach(async () => {
        await live?.execute(`drop table if exists ${ASSIGNMENTS}`).catch(() => {});
        await live?.disconnect().catch(() => {});
        live = undefined;
      });

      it('with the guard: one SAFE replace, applied; two units admitted, a second row without one refused', async () => {
        live = new SqlDriver(c.config());
        const { drift } = rig(live);
        await live.execute(`drop table if exists ${ASSIGNMENTS}`);
        await live.initObjects(assignments(OLD_KEY));
        await live.initObjects(assignments(NEW_KEY));
        expect(await drift()).toEqual([]);
        await live.execute(c.id === 'pg' ? GUARD_SQL : MYSQL_GUARD_SQL);
        await retiresTheOldKey(live);
      });
    });
  });
}
