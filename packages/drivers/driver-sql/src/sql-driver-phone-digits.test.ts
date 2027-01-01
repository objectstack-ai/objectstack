// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `PhoneDigits` comparand on every dialect: a stored number is found by its
 * digits whatever spelling it was stored in, and the row is not changed.
 *
 * SQLite runs everywhere; PostgreSQL and MySQL run in the "Temporal Conformance
 * (live PG + MySQL)" job.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PhoneDigits } from '@objectstack/spec/data';
import { SqlDriver } from './sql-driver.js';
import { DIALECT_CELLS, declareDialectCell } from './live-dialect-matrix.testkit.js';

const TABLE = 'phone_digits_rows';
const STORED: Array<[id: string, phone: string | null]> = [
  ['bare', '+12025550133'],
  ['hyphens', '+1 202-555-0112'],
  ['brackets', '(202) 555.0133'],
  ['prefix', '0012025550133'],
  ['other', '+44 20 7946 0958'],
  ['none', null],
];
/** typed digits, and the rows they find. The first five are the card's table. */
const CASES: Array<[digits: string, found: string[]]> = [
  ['2025550133', ['bare', 'brackets', 'prefix']],
  ['12025550133', ['bare', 'prefix']],
  ['2025550112', ['hyphens']],
  ['12025550112', ['hyphens']],
  ['442079460958', ['other']],
  ['5550133', ['bare', 'brackets', 'prefix']],
  ['2025550199', []],
];

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, 'a telephone number found by its digits', (c) => {
    describe(`PhoneDigits (${c.label})`, () => {
      let driver: SqlDriver;
      beforeAll(async () => {
        driver = new SqlDriver(c.config());
        await driver.getKnex().schema.dropTableIfExists(TABLE);
        await driver.initObjects([{ name: TABLE, fields: { phone: { type: 'phone' }, name: { type: 'text' } } }]);
        for (const [id, phone] of STORED) {
          await driver.create(TABLE, { id, phone, name: id }, { bypassTenantAudit: true });
        }
      });
      afterAll(async () => {
        if (!driver) return;
        await driver.getKnex().schema.dropTableIfExists(TABLE);
        await driver.disconnect();
      });

      const find = async (where: unknown) =>
        (await driver.find(TABLE, { where } as never, { bypassTenantAudit: true } as never)).map((row) => String(row.id)).sort();

      it('declares the capability', () => {
        expect(driver.supports.phoneDigitsMatch).toBe(true);
      });

      it.each(CASES)('%s', async (digits, found) => {
        const where = { phone: { $icontains: PhoneDigits.of(digits) } };
        expect(await find(where)).toEqual([...found].sort());
        expect(await driver.count(TABLE, { where } as never, { bypassTenantAudit: true } as never)).toBe(found.length);
      });

      it('composes under $or, $and and $not, and leaves the stored text alone', async () => {
        const phone = { $icontains: PhoneDigits.of('2025550112') };
        expect(await find({ $or: [{ phone }, { name: { $icontains: 'other' } }] })).toEqual(['hyphens', 'other']);
        expect(await find({ $and: [{ phone }, { name: 'other' }] })).toEqual([]);
        expect(await find({ $not: { phone } })).not.toContain('hyphens');
        const [row] = await driver.find(TABLE, { where: { id: 'hyphens' } } as never, { bypassTenantAudit: true } as never);
        expect(row?.phone).toBe('+1 202-555-0112');
      });

      it.each(['$contains', '$startsWith', '$eq', '$ne'])('%s refuses it', async (operator) => {
        await expect(find({ phone: { [operator]: PhoneDigits.of('2025550112') } }))
          .rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
      });

      it('a copy that lost the brand is refused, as any object is', async () => {
        await expect(find({ phone: { $icontains: { digits: '2025550112' } } }))
          .rejects.toMatchObject({ code: 'INVALID_FILTER', status: 400 });
      });
    });
  });
}
