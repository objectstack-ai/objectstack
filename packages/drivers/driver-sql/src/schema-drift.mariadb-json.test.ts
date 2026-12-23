// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43128] MariaDB keeps a `json` column as `longtext` with a `json_valid`
 * CHECK, and the drift check reads it as the json column it is, while a column
 * of really another type is still reported.
 *
 * Live, on the server `OS_TEST_MYSQL_URL` names: each case holds on MySQL and
 * on MariaDB alike, which is the point.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { LIVE_CELL_TIMEOUT_MS, MYSQL_CELL, declareDialectCell } from './live-dialect-matrix.testkit.js';

const BYPASS = { bypassTenantAudit: true } as const;
const TABLE = 't43128';
const OBJECT = {
  name: TABLE,
  fields: {
    title: { type: 'text' },
    tags: { type: 'select', multiple: true, options: [] },
    picks: { type: 'multiselect', options: [] },
    meta: { type: 'json' },
    place: { type: 'location' },
  },
};
const ROW = { title: 'a', tags: ['x', 'y'], picks: ['p'], meta: { a: 1 }, place: { lat: 1, lng: 2 } };

declareDialectCell(MYSQL_CELL, '[#43128] json columns in the drift check', (cell) => {
  describe(`[#43128] json columns in the drift check: ${cell.label}`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
    let driver: SqlDriver;
    let knex: Knex;
    const typeChanges = async (): Promise<Array<{ column?: string; actual?: string }>> =>
      (await driver.detectManagedDrift())
        .filter((d) => d.op.type === 'manual_column_type_change')
        .map((d) => ({ column: d.column, actual: d.actual }));

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      await driver.connect();
      knex = driver.getKnex();
      await knex.raw(`DROP TABLE IF EXISTS ${TABLE}`);
      await driver.initObjects([OBJECT] as never);
    });
    afterAll(async () => {
      await knex.raw(`DROP TABLE IF EXISTS ${TABLE}`);
      await driver.disconnect();
    });

    it('a table the platform just made shows no column change, and its json columns read as json', async () => {
      expect(await typeChanges()).toEqual([]);
      const { columns } = (await driver.introspectSchema()).tables[TABLE]!;
      expect(columns.filter((c) => c.type === 'json').map((c) => c.name)).toEqual(['tags', 'picks', 'meta', 'place']);
      const row = await driver.create(TABLE, ROW, BYPASS);
      expect(await driver.findOne(TABLE, { where: { id: row.id } } as never, BYPASS)).toMatchObject(ROW);
      await driver.delete(TABLE, row.id as string, BYPASS);
    });

    it.each(['varchar(255)', 'text', 'longtext'])('a json column made %s by hand is still listed', async (type) => {
      await knex.raw(`ALTER TABLE ${TABLE} MODIFY tags ${type}`);
      expect(await typeChanges()).toEqual([{ column: 'tags', actual: type.replace(/\(.*/, '') }]);
      // What the finding says of such a column: a list is read back as one string.
      const row = await driver.create(TABLE, ROW, BYPASS);
      expect(typeof (await driver.findOne(TABLE, { where: { id: row.id } } as never, BYPASS))?.tags).toBe('string');
      await driver.delete(TABLE, row.id as string, BYPASS);

      await knex.raw(`ALTER TABLE ${TABLE} MODIFY tags json`);
      expect(await typeChanges()).toEqual([]);
    });
  });
});
