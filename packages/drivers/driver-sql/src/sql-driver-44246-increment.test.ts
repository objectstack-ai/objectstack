// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #44246: `SqlDriver.incrementById`, the driver half of "take 3 if there are 3".
 *
 * Runs on SQLite, and on PostgreSQL and MySQL where the live cells are
 * provisioned. The concurrency cases use one driver per buyer on the live
 * dialects, so each buyer is a session of its own.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '../src/index.js';
import { DIALECT_CELLS, MYSQL_CELL, PG_CELL, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const TABLE = 'os44246_stock';
const SHAPE = {
  name: TABLE,
  tenancy: { enabled: true },
  fields: {
    organization_id: { type: 'string' },
    status: { type: 'string' },
    qty: { type: 'number' },
    value: { type: 'currency' },
    stars: { type: 'rating' },
  },
} as any;

function suite(cell: DialectCell) {
  describe(`sql-driver: incrementById (${cell.label}) [#44246]`, () => {
    let driver: SqlDriver;
    const others: SqlDriver[] = [];
    const stored = async (id = 'r1') => (await driver.findOne(TABLE, { where: { id } }))!;

    beforeEach(async () => {
      driver = new SqlDriver(cell.config());
      await driver.execute(`drop table if exists ${TABLE}`).catch(() => {});
      await driver.initObjects([SHAPE]);
      await driver.create(TABLE, { id: 'r1', organization_id: 'org_a', status: 'open', qty: 10, value: 100, stars: 2 });
    });
    afterEach(async () => {
      while (others.length > 0) await others.pop()!.disconnect();
      await driver.execute(`drop table if exists ${TABLE}`).catch(() => {});
      await driver.disconnect();
    });

    it('takes an amount away, and answers the row as it wrote it', async () => {
      const row = await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -3, min: 0 } } });
      expect(row).toMatchObject({ id: 'r1', qty: 7, value: 100, status: 'open' });
      expect(await stored()).toEqual(row);
    });

    it('allows a result equal to a bound, and writes nothing past it', async () => {
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -11, min: 0 } } })).toBeNull();
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1, max: 10 } } })).toBeNull();
      expect((await stored()).qty).toBe(10);
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 2, max: 12 } } })).toMatchObject({ qty: 12 });
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -12, min: 0 } } })).toMatchObject({ qty: 0 });
    });

    it('without a bound, writes a result below zero', async () => {
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -11 } } })).toMatchObject({ qty: -1 });
    });

    it('writes several fields and ordinary values together, or none of them', async () => {
      expect(await driver.incrementById(TABLE, 'r1', {
        increment: { qty: { by: -3, min: 0 }, value: { by: -101, min: 0 } },
        set: { status: 'sold' },
      })).toBeNull();
      expect(await stored()).toMatchObject({ qty: 10, value: 100, status: 'open' });
      expect(await driver.incrementById(TABLE, 'r1', {
        increment: { qty: { by: -3, min: 0 }, value: { by: -30, min: 0 } },
        set: { status: 'sold' },
      })).toMatchObject({ qty: 7, value: 70, status: 'sold' });
    });

    it('stamps updated_at on a write, and leaves the caller\'s values untouched', async () => {
      await driver.update(TABLE, 'r1', { updated_at: '2020-01-01T00:00:00.000Z' }, { preserveAudit: true });
      const set = { status: 'sold' };
      const row = await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -1 } }, set });
      expect(new Date(row!.updated_at as string).getTime()).toBeGreaterThan(Date.parse('2025-01-01'));
      expect(set).toEqual({ status: 'sold' });
    });

    it('never reads an empty field as 0', async () => {
      await driver.create(TABLE, { id: 'empty', organization_id: 'org_a', qty: null });
      expect(await driver.incrementById(TABLE, 'empty', { increment: { qty: { by: 5 } }, set: { status: 'x' } })).toBeNull();
      expect(await stored('empty')).toMatchObject({ qty: null, status: null });
    });

    it('writes only where the condition holds', async () => {
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1 } }, where: { status: 'closed' } })).toBeNull();
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1 } }, where: { qty: 9 } })).toBeNull();
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1 } }, where: { status: 'open', qty: 10 } })).toMatchObject({ qty: 11 });
    });

    it('answers a missing row, and another organization\'s row, with null', async () => {
      expect(await driver.incrementById(TABLE, 'nope', { increment: { qty: { by: 1 } } })).toBeNull();
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1 } } }, { tenantId: 'org_b' })).toBeNull();
      expect((await stored()).qty).toBe(10);
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1 } } }, { tenantId: 'org_a' })).toMatchObject({ qty: 11 });
    });

    // `null` says "nothing was written", so a write must never answer it. MySQL reads the row back.
    it.each([
      ['organization_id', 'org_b', { tenantId: 'org_a' }],
      ['organization_id', 'org_b', { tenantId: 'org_a', tenantIds: ['org_a', 'org_c'] }],
    ])('answers the row it wrote when `set` changes %s to %s', async (field, value, options) => {
      const row = await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -3, min: 0 } }, set: { [field]: value } }, options);
      expect(row).toMatchObject({ id: 'r1', qty: 7, organization_id: value });
      expect(await stored()).toEqual(row);
    });

    it.runIf(cell.label === MYSQL_CELL.label)('throws, and leaves the row as it was, when the row it wrote cannot be read back', async () => {
      await driver.execute(`create trigger ${TABLE}_moves before update on ${TABLE} for each row set new.id = 'elsewhere'`);
      await expect(driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -3, min: 0 } } })).rejects.toThrow(/could not be read back/);
      expect(await stored()).toMatchObject({ id: 'r1', qty: 10 });
    });

    // [stored, by, how many times, what is left]. SQLite stores a float: a plain `q + ?` there fails
    // the first three and 4.35; rounding to 15 digits loses the cents of 12345678901234.56.
    it.each([
      [0.3, -0.1, 3, 0],
      [1.1, -0.1, 11, 0],
      [1000000.1, -1000000, 1, 0.1],
      [0.7, -0.7, 1, 0],
      [4.35, -0.01, 435, 0],
      [1234567890123.45, -0.01, 1, 1234567890123.44],
      [12345678901234.56, -0.01, 1, 12345678901234.55],
      [1000000000000, 0.001, 1, 1000000000000.001],
      [0.001, 1000000000000, 1, 1000000000000.001],
    ])('decimals: %d changed by %d, %d times, leaves %d', async (start, by, times, left) => {
      await driver.update(TABLE, 'r1', { qty: start });
      for (let i = 0; i < times; i++) {
        expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by, min: 0 } } }), `step ${i + 1}`).not.toBeNull();
      }
      expect((await stored()).qty).toBe(left);
    }, 60_000);

    it('keeps small and large numbers whole', async () => {
      await driver.update(TABLE, 'r1', { qty: 1e-7, value: 999999999999999 });
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1e-7 }, value: { by: -1 } } }))
        .toMatchObject({ qty: 2e-7, value: 999999999999998 });
    });

    it('whole numbers are exact up to 2^53, the largest a JavaScript number counts to', async () => {
      await driver.update(TABLE, 'r1', { qty: Number.MAX_SAFE_INTEGER - 1 });
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1 } } })).toMatchObject({ qty: Number.MAX_SAFE_INTEGER });
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -9007199254740990, min: 0 } } })).toMatchObject({ qty: 1 });
    });

    it.skipIf(cell.live)('past 2^53 an amount can be lost on a float column, as the contract names', async () => {
      await driver.update(TABLE, 'r1', { qty: 2 ** 53 });
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1 } } })).toMatchObject({ qty: 2 ** 53 });
    });

    it('a field may be named like a member every object has', async () => {
      await expect(driver.incrementById(TABLE, 'r1', { increment: { constructor: { by: 1 } } as any })).rejects.not.toThrow(/in both/);
    });

    it('a whole-number column takes whole amounts only', async () => {
      await expect(driver.incrementById(TABLE, 'r1', { increment: { stars: { by: 0.5 } } })).rejects.toMatchObject({
        code: 'VALIDATION_FAILED', status: 400, fields: [{ field: 'stars', code: 'invalid_number', message: expect.stringMatching(/whole number/) }],
      });
      expect(await driver.incrementById(TABLE, 'r1', { increment: { stars: { by: 1, max: 5 } } })).toMatchObject({ stars: 3 });
    });

    // SQLite stores a float, which holds these.
    describe.runIf(cell.live)('a number its column cannot hold', () => {
      it.each([
        ['an amount', { qty: { by: 1e40 } }, 'qty', 'max_value'],
        ['a negative amount', { qty: { by: -1e40 } }, 'qty', 'min_value'],
        ['an amount past every decimal', { qty: { by: 1e200 } }, 'qty', 'max_value'],
        ['a sum past a whole-number column', { stars: { by: 1e10 } }, 'stars', 'max_value'],
        ['a sum below a whole-number column', { stars: { by: -1e10 } }, 'stars', 'min_value'],
      ])('is refused with the field named, and nothing is written: %s', async (_name, increment, field, code) => {
        await expect(driver.incrementById(TABLE, 'r1', { increment: increment as any })).rejects.toMatchObject({
          code: 'VALIDATION_FAILED', status: 400, fields: [{ field, code, message: `${field} is outside the range its database column can store.` }],
        });
        expect(await stored()).toMatchObject({ qty: 10, stars: 2 });
      });

      it('is refused where only the sum is too large, beside a field that is not meant', async () => {
        await driver.update(TABLE, 'r1', { qty: 9.9e34 });
        await expect(driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 9.9e34 }, stars: { by: 1 } } })).rejects.toMatchObject({
          code: 'VALIDATION_FAILED', status: 400, fields: [{ field: 'qty', code: 'max_value' }],
        });
        expect((await stored()).stars).toBe(2);
      });
    });

    it('a bound past the column\'s range is always met, or never', async () => {
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1, min: -1e40, max: 1e40 } } })).toMatchObject({ qty: 11 });
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1, min: 1e40 } } })).toBeNull();
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1, max: -1e40 } } })).toBeNull();
      expect((await stored()).qty).toBe(11);
    });

    it.each([
      ['no field', { increment: {} }],
      ['no change at all', undefined],
      ['by 0', { increment: { qty: { by: 0 } } }],
      ['by missing', { increment: { qty: {} } }],
      ['by as text', { increment: { qty: { by: '3' } } }],
      ['by NaN', { increment: { qty: { by: Number.NaN } } }],
      ['min not finite', { increment: { qty: { by: 1, min: Number.NEGATIVE_INFINITY } } }],
      ['min above max', { increment: { qty: { by: 1, min: 5, max: 4 } } }],
      ['the id in set', { increment: { qty: { by: 1 } }, set: { id: 'r2' } }],
      ['the id in increment', { increment: { id: { by: 1 } } }],
      ['one field twice', { increment: { qty: { by: 1 } }, set: { qty: 4 } }],
    ])('refuses a malformed change before any statement: %s', async (_name, change) => {
      await expect(driver.incrementById(TABLE, 'r1', change as any)).rejects.toThrow(TypeError);
      expect((await stored()).qty).toBe(10);
    });

    it('joins the caller\'s transaction', async () => {
      const trx = await driver.beginTransaction();
      expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -4 } } }, { transaction: trx })).toMatchObject({ qty: 6 });
      await driver.rollback(trx);
      expect((await stored()).qty).toBe(10);
    });

    it.each([
      { buyers: 20, by: -1, stock: 10, sold: 10, left: 0 },
      { buyers: 40, by: -3, stock: 50, sold: 16, left: 2 },
    ])('$buyers buyers of $by with $stock in stock: $sold sales, $left left', async ({ buyers, by, stock, sold, left }) => {
      await driver.update(TABLE, 'r1', { qty: stock });
      for (let i = 0; cell.live && i < buyers; i++) {
        const buyer = new SqlDriver(cell.config());
        others.push(buyer);
        await buyer.initObjects([SHAPE]);
      }
      const answers = await Promise.all(Array.from({ length: buyers }, (_, i) =>
        (others[i] ?? driver).incrementById(TABLE, 'r1', { increment: { qty: { by, min: 0 } } })));
      const written = answers.filter((row) => row !== null).map((row) => row!.qty as number);
      expect(written).toHaveLength(sold);
      expect((await stored()).qty).toBe(left);
      // Each buyer is answered its own result, never a later buyer's.
      expect(written.sort((a, b) => b - a)).toEqual(Array.from({ length: sold }, (_, i) => stock + by * (i + 1)));
    }, 120_000);
  });
}

for (const cell of DIALECT_CELLS) declareDialectCell(cell, 'increment [#44246]', suite);

/**
 * Tables built before number columns were decimal still hold 4-byte floats.
 * One keeps about 7 digits: 20000000 less 1 passes `min: 0` and stores 20000000.
 */
const floatColumns = (single: string, double: string, decimal: string, type: (column: string, to: string) => string) => (cell: DialectCell) => {
  let driver: SqlDriver;
  beforeEach(async () => {
    driver = new SqlDriver(cell.config());
    await driver.execute(`drop table if exists ${TABLE}`);
    await driver.initObjects([SHAPE]);
    await driver.execute(type('qty', single));
    await driver.execute(type('value', double));
    await driver.create(TABLE, { id: 'r1', organization_id: 'org_a', status: 'open', qty: 20000000, value: 12345678901234.56, stars: 2 });
  });
  afterEach(async () => {
    await driver.execute(`drop table if exists ${TABLE}`);
    await driver.disconnect();
  });

  it('a 4-byte float is refused by name with 501, never sold from without going down', async () => {
    for (const by of [-1, -0.7]) {
      await expect(driver.incrementById(TABLE, 'r1', { increment: { stars: { by: 1 }, qty: { by, min: 0 } }, set: { status: 'sold' } }))
        .rejects.toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501, message: expect.stringMatching(/column 'qty' is a 4-byte float/) });
    }
    expect(await driver.findOne(TABLE, { where: { id: 'r1' } })).toMatchObject({ qty: 20000000, status: 'open', stars: 2 });
  });

  it('is refused on the caller\'s own transaction, which stays usable', async () => {
    const trx = await driver.beginTransaction();
    await expect(driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -1 } } }, { transaction: trx })).rejects.toMatchObject({ status: 501 });
    expect(await driver.incrementById(TABLE, 'r1', { increment: { stars: { by: 1 } } }, { transaction: trx })).toMatchObject({ stars: 3 });
    await driver.commit(trx);
  });

  it('the other columns of the table are changed, an 8-byte float with every digit it is read with', async () => {
    expect(await driver.incrementById(TABLE, 'r1', { increment: { stars: { by: 1 }, value: { by: -0.01, min: 0 } } }))
      .toMatchObject({ stars: 3, value: 12345678901234.55 });
  });

  it('works once the column is converted, with no restart', async () => {
    await expect(driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -1 } } })).rejects.toMatchObject({ status: 501 });
    await driver.execute(type('qty', decimal));
    expect(await driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -1, min: 0 } } })).toMatchObject({ qty: 19999999 });
  });

  it('reads the catalog once for a column, also beside a 4-byte float', async () => {
    const asked: string[] = [];
    (driver as any).knex.on('query', ({ sql }: { sql: string }) => { if (/pg_attribute|information_schema/.test(sql)) asked.push(sql); });
    for (let i = 0; i < 3; i++) await driver.incrementById(TABLE, 'r1', { increment: { stars: { by: 1 } } });
    expect(asked).toHaveLength(1);
  });

  it('an external object: the remote table and column are the ones read', async () => {
    const external = new SqlDriver({ ...cell.config(), schemaMode: 'external' } as any);
    try {
      await external.connect();
      external.registerExternalObject({
        name: 'os44246_ext',
        external: { remoteName: TABLE, columnMap: { qty: 'on_hand', stars: 'rank_no' } },
        fields: { on_hand: { type: 'number' }, rank_no: { type: 'number' } },
      } as any);
      await expect(external.incrementById('os44246_ext', 'r1', { increment: { on_hand: { by: -1, min: 0 } } }))
        .rejects.toMatchObject({ status: 501, message: expect.stringMatching(/column 'qty' is a 4-byte float/) });
      expect(await external.incrementById('os44246_ext', 'r1', { increment: { rank_no: { by: 1 } } })).toMatchObject({ rank_no: 3 });
    } finally {
      await external.disconnect();
    }
  });

  it.runIf(cell.label === MYSQL_CELL.label)('a client that answers numbers as text reads the same types', async () => {
    const url = new URL(String(cell.config().connection));
    url.searchParams.set('supportBigNumbers', 'true');
    url.searchParams.set('bigNumberStrings', 'true');
    const text = new SqlDriver({ ...cell.config(), connection: url.toString() } as any);
    try {
      await text.initObjects([SHAPE]);
      await expect(text.incrementById(TABLE, 'r1', { increment: { qty: { by: -1 } } })).rejects.toMatchObject({ status: 501 });
      expect(Number((await text.incrementById(TABLE, 'r1', { increment: { stars: { by: 1 } } }))!.stars)).toBe(3);
    } finally {
      await text.disconnect();
    }
  });

  it.runIf(cell.label === PG_CELL.label)('a domain over a domain over real is a 4-byte float', async () => {
    await driver.execute('drop domain if exists os44246_outer');
    await driver.execute('drop domain if exists os44246_inner');
    await driver.execute('create domain os44246_inner as real');
    await driver.execute('create domain os44246_outer as os44246_inner');
    try {
      await driver.execute(type('qty', 'os44246_outer'));
      await expect(driver.incrementById(TABLE, 'r1', { increment: { qty: { by: -1 } } })).rejects.toMatchObject({ status: 501 });
    } finally {
      await driver.execute(type('qty', 'real'));
      await driver.execute('drop domain os44246_outer');
      await driver.execute('drop domain os44246_inner');
    }
  });
};
declareDialectCell(PG_CELL, 'increment on float columns [#44246]',
  floatColumns('real', 'double precision', 'numeric', (column, to) => `alter table ${TABLE} alter column ${column} type ${to}`));
declareDialectCell(MYSQL_CELL, 'increment on float columns [#44246]',
  floatColumns('float', 'double', 'decimal(65,30)', (column, to) => `alter table ${TABLE} modify ${column} ${to}`));

describe('sql-driver: incrementById finds its table and columns as update() does [#44246]', () => {
  let driver: any;
  const open = (extra: object = {}) => {
    driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true, pool: { min: 1, max: 1 }, ...extra } as any);
    return driver;
  };
  afterEach(async () => { await driver?.disconnect(); });

  it('a rotated object: the shard that holds the row', async () => {
    const object = {
      name: 'os44246_rot',
      fields: { hits: { type: 'number' }, created_at: { type: 'datetime' } },
      lifecycle: { class: 'telemetry', storage: { strategy: 'rotation', shards: 3, unit: 'day' } },
    };
    const day = Date.parse('2036-08-01T12:00:00.000Z');
    await open().initObjects([object]);
    await driver.rotateShards(object, day);
    await driver.create('os44246_rot', { id: 'old', hits: 1, created_at: new Date(day) });
    await driver.rotateShards(object, day + 86_400_000);
    await driver.create('os44246_rot', { id: 'new', hits: 1, created_at: new Date(day + 86_400_000) });
    expect(await driver.incrementById('os44246_rot', 'old', { increment: { hits: { by: 2 } } })).toMatchObject({ id: 'old', hits: 3 });
    expect(await driver.incrementById('os44246_rot', 'gone', { increment: { hits: { by: 2 } } })).toBeNull();
    expect(await driver.findOne('os44246_rot', { where: { id: 'new' } })).toMatchObject({ hits: 1 });
  });

  it('a federated object: the remote key and columns its columnMap names', async () => {
    await open({ schemaMode: 'external' }).connect();
    await driver.execute('create table legacy_part (id integer, CODE text primary key, ON_HAND float, LABEL text)');
    await driver.execute("insert into legacy_part values (1, 'B', 5, 'bolt'), (2, 'A', 5, 'anchor')");
    driver.registerExternalObject({
      name: 'part',
      external: { remoteName: 'legacy_part', columnMap: { CODE: 'id', ON_HAND: 'qty', LABEL: 'label' } },
      fields: { qty: { type: 'number' }, label: { type: 'text' } },
    });
    expect(await driver.incrementById('part', 'A', { increment: { qty: { by: -5, min: 0 } }, set: { label: 'gone' }, where: { label: 'anchor' } }))
      .toMatchObject({ id: 'A', qty: 0, label: 'gone' });
    expect(await driver.findOne('part', { where: { id: 'B' } })).toMatchObject({ qty: 5, label: 'bolt' });
  });

  it('a table without updated_at: the change lands unstamped', async () => {
    await open().initObjects([{ name: 'os44246_bare', fields: { qty: { type: 'number' } } }]);
    await driver.execute('alter table os44246_bare drop column updated_at');
    driver.tablesWithTimestamps.delete('os44246_bare');
    driver.updatedAtColumnState.set('os44246_bare', 'presumed');
    await driver.execute("insert into os44246_bare (id, qty) values ('r1', 5)");
    expect(await driver.incrementById('os44246_bare', 'r1', { increment: { qty: { by: -5, min: 0 } } })).toMatchObject({ qty: 0 });
    expect(await driver.incrementById('os44246_bare', 'r1', { increment: { qty: { by: -5, min: 0 } } })).toBeNull();
  });
});

describe('sql-driver: incrementById where it is not implemented [#44246]', () => {
  it.each(['mssql', 'oracledb'])('%s is refused, NOT_IMPLEMENTED / 501, before any connection', async (client) => {
    const driver = Object.create(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }));
    Object.defineProperty(driver, 'config', { value: { client } });
    await expect(driver.incrementById(TABLE, 'r1', { increment: { qty: { by: 1 } } }))
      .rejects.toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
  });
});
