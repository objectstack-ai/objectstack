// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42787] A row created without an id gets a key its table can hold.
 *
 * An imported table keys as its own system decided. The driver minted a nanoid
 * for every row that arrived without an id, which SQL Server refuses for a
 * `uniqueidentifier` or an `IDENTITY` key and Oracle for a `RAW(16)` or a
 * `NUMBER` one, so no row could be created there.
 *
 * Two parts:
 *  1. how a catalog answer decides, over a stand-in catalog: this part runs
 *     everywhere, because no CI job provisions SQL Server or Oracle;
 *  2. the same tables on a live SQL Server and a live Oracle, opt-in through
 *     `OS_TEST_MSSQL_URL` and `OS_TEST_ORACLE_URL` (a named skip without them).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { assignInsertKey, insertKeySource, type InsertKeyHost } from './sql-driver-federated-key.js';
import { SqlDriver } from './sql-driver.js';
import {
  EXPECT_MSSQL_FEDERATION,
  LIVE_CELL_TIMEOUT_MS,
  MSSQL_FEDERATION_CELL,
  ORACLE_CELL,
  declareDialectCell,
} from './live-dialect-matrix.testkit.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const BYPASS = { bypassTenantAudit: true } as const;

describe('[#42787] the catalog type of the key column decides who makes the key', () => {
  type Read = { sql: string; bindings: unknown[] };
  function host(dialect: 'mssql' | 'oracle' | 'other', answer: () => unknown[], table = 'accounts', schema?: string) {
    const reads: Read[] = [];
    const client = { dialect, raw: async (sql: string, bindings: unknown[]) => { reads.push({ sql, bindings }); return answer(); } };
    const it = {
      physicalTableByObject: { acct: table },
      getBuilder: () => ({ client, _single: { table, schema } }),
      remoteColumn: () => 'ACCT_ID',
    } as unknown as InsertKeyHost;
    return { host: it, reads };
  }

  it.each([
    ['uniqueidentifier', 'uuid'],
    ['int', 'database'],
    ['bigint', 'database'],
    ['decimal', 'database'],
    ['nvarchar', 'nanoid'],
    ['char', 'nanoid'],
  ])('SQL Server %s: %s', async (type, source) => {
    expect(await insertKeySource(host('mssql', () => [{ type }]).host, 'acct')).toBe(source);
  });

  it.each([
    ['RAW', 16, 'uuid'],
    ['RAW', 32, 'nanoid'],
    ['NUMBER', 22, 'database'],
    ['VARCHAR2', 36, 'nanoid'],
  ])('Oracle %s(%i): %s', async (DATA_TYPE, DATA_LENGTH, source) => {
    expect(await insertKeySource(host('oracle', () => [{ DATA_TYPE, DATA_LENGTH }]).host, 'acct')).toBe(source);
  });

  it('asks about the physical column of the physical table, a schema spelled into the name included', async () => {
    const mssql = host('mssql', () => [{ type: 'int' }], 'sales.we]ird');
    await insertKeySource(mssql.host, 'acct');
    expect(mssql.reads[0]!.bindings).toEqual(['[sales].[we]]ird]', 'ACCT_ID']);
    const oracle = host('oracle', () => [{ DATA_TYPE: 'NUMBER', DATA_LENGTH: 22 }], 'ACCOUNTS', 'ERP');
    await insertKeySource(oracle.host, 'acct');
    expect(oracle.reads[0]!.bindings).toEqual(['ERP', 'ACCOUNTS', 'ACCT_ID']);
  });

  it('reads a table once, and on the transaction the insert runs in', async () => {
    const { host: h, reads } = host('mssql', () => [{ type: 'uniqueidentifier' }]);
    const onTransaction: unknown[] = [];
    const transaction = { raw: async (...a: unknown[]) => { onTransaction.push(a); return [{ type: 'uniqueidentifier' }]; } };
    expect(await insertKeySource(h, 'acct', { transaction } as never)).toBe('uuid');
    expect(await insertKeySource(h, 'acct')).toBe('uuid');
    expect([onTransaction.length, reads.length]).toEqual([1, 0]);
  });

  it('a read that fails or finds no column keeps the nanoid, and is asked again', async () => {
    let answer: () => unknown[] = () => { throw new Error('permission denied'); };
    const { host: h, reads } = host('mssql', () => answer());
    expect(await insertKeySource(h, 'acct')).toBe('nanoid');
    answer = () => [];
    expect(await insertKeySource(h, 'acct')).toBe('nanoid');
    answer = () => [{ type: 'uniqueidentifier' }];
    expect(await insertKeySource(h, 'acct')).toBe('uuid');
    expect(reads).toHaveLength(3);
  });

  it('an unlisted dialect, and a table the platform made, keep the nanoid and read nothing', async () => {
    const other = host('other', () => [{ type: 'uuid' }]);
    expect(await insertKeySource(other.host, 'acct')).toBe('nanoid');
    const managed = host('mssql', () => [{ type: 'uniqueidentifier' }]);
    expect(await insertKeySource(managed.host, 'not_external')).toBe('nanoid');
    expect([...other.reads, ...managed.reads]).toEqual([]);
  });

  it('writes the form, and leaves no id key at all where the database makes it', () => {
    const uuid: Record<string, unknown> = {}, minted: Record<string, unknown> = {}, none: Record<string, unknown> = { id: undefined };
    assignInsertKey(uuid, 'uuid');
    assignInsertKey(minted, 'nanoid');
    assignInsertKey(none, 'database');
    expect(uuid.id).toMatch(UUID);
    expect(minted.id).not.toMatch(UUID);
    expect('id' in none).toBe(false);
  });
});

interface LiveCell {
  config(): ConstructorParameters<typeof SqlDriver>[0];
  oracle: boolean;
}

/** One key column per shape. `none` is a number nothing fills in. */
const KEYS = {
  uuid: ['uniqueidentifier NOT NULL PRIMARY KEY', 'RAW(16) NOT NULL PRIMARY KEY'],
  uuid_default: ['uniqueidentifier DEFAULT NEWSEQUENTIALID() PRIMARY KEY', 'RAW(16) DEFAULT SYS_GUID() PRIMARY KEY'],
  identity: ['int IDENTITY(100,1) PRIMARY KEY', 'NUMBER GENERATED ALWAYS AS IDENTITY (START WITH 100) PRIMARY KEY'],
  sequence: ['int DEFAULT (NEXT VALUE FOR os42787_seq) PRIMARY KEY', 'NUMBER DEFAULT OS42787_SEQ.NEXTVAL PRIMARY KEY'],
  filled_by_trigger: [null, 'NUMBER PRIMARY KEY'],
  text: ['nvarchar(100) PRIMARY KEY', 'VARCHAR2(100) PRIMARY KEY'],
  none: ['int PRIMARY KEY', 'NUMBER PRIMARY KEY'],
} as const;
type Shape = keyof typeof KEYS;

function declareLiveKeys(cell: LiveCell): void {
  const table = (shape: string): string => `OS42787_${shape.toUpperCase()}`;
  const object = (shape: string): string => `k42787_${shape}`;
  const typeOf = (shape: Shape): string | null => KEYS[shape][cell.oracle ? 1 : 0];
  const shapes = (Object.keys(KEYS) as Shape[]).filter((s) => typeOf(s) !== null);
  let driver: SqlDriver;
  let knex: Knex;

  const drop = async (): Promise<void> => {
    for (const shape of shapes) {
      for (const name of [shape, `${shape}_qualified`]) await knex.raw(`DROP TABLE ${table(name)}`).catch(() => undefined);
    }
    await knex.raw('DROP SEQUENCE os42787_seq').catch(() => undefined);
  };

  beforeAll(async () => {
    driver = new SqlDriver(cell.config());
    await driver.connect();
    knex = driver.getKnex();
    await drop();
    await knex.raw(`CREATE SEQUENCE os42787_seq ${cell.oracle ? '' : 'AS int '}START WITH 500`);
    const [owner] = (await knex.raw(
      cell.oracle ? `SELECT SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') AS "o" FROM DUAL` : 'SELECT SCHEMA_NAME() AS o',
    )) as unknown as Array<{ o: string }>;
    for (const shape of shapes) {
      for (const name of [shape, `${shape}_qualified`]) {
        await knex.raw(`CREATE TABLE ${table(name)} (KEY_COL ${typeOf(shape)}, TITLE ${cell.oracle ? 'VARCHAR2(50)' : 'nvarchar(50)'})`);
        if (shape === 'filled_by_trigger') {
          await knex.raw(
            `CREATE TRIGGER ${table(name)}_T BEFORE INSERT ON ${table(name)} FOR EACH ROW BEGIN :NEW.KEY_COL := OS42787_SEQ.NEXTVAL; END;`,
          );
        }
        (driver as any).registerExternalObject({
          name: object(name),
          external: {
            remoteName: table(name),
            ...(name === shape ? {} : { remoteSchema: owner!.o }),
            columnMap: { KEY_COL: 'id', TITLE: 'title' },
          },
          fields: { title: { type: 'text' } },
        });
      }
    }
  }, LIVE_CELL_TIMEOUT_MS);

  afterAll(async () => {
    try { await drop(); } finally { await driver?.disconnect(); }
  }, LIVE_CELL_TIMEOUT_MS);

  const accepted = shapes.filter((s) => s !== 'none');
  const expectForm = (shape: string, id: unknown): void => {
    if (shape.startsWith('uuid')) expect(String(id)).toMatch(UUID);
    else if (shape.startsWith('text')) expect(String(id)).not.toMatch(/^\d+$/);
    else expect(Number(id)).toBeGreaterThanOrEqual(100);
  };

  it.each(accepted.flatMap((s) => [s, `${s}_qualified`]))('%s: create, batch create and update answer the stored rows', async (shape) => {
    const name = object(shape);
    const one = (await driver.create(name, { title: 'one' }, BYPASS))!;
    expectForm(shape, one.id);
    expect(one.title).toBe('one');

    const batch = await driver.bulkCreate(name, [{ title: 'two' }, { title: 'three' }], BYPASS);
    expect(batch.map((r) => r.title)).toEqual(['two', 'three']);
    for (const row of batch) {
      expectForm(shape, row.id);
      expect((await driver.findOne(name, { where: { id: row.id } } as never, BYPASS))?.title).toBe(row.title);
    }

    const updated = await driver.update(name, one.id as string, { title: 'edited' }, BYPASS);
    expect(updated).toMatchObject({ id: one.id, title: 'edited' });
  });

  it('a create inside the caller’s transaction rolls back with it', async () => {
    const name = object('identity');
    const before = await driver.count(name, {} as never, BYPASS);
    const trx = await knex.transaction();
    const row = await driver.create(name, { title: 'gone' }, { ...BYPASS, transaction: trx } as never);
    expect(Number(row.id)).toBeGreaterThanOrEqual(100);
    await trx.rollback();
    expect(await driver.count(name, {} as never, BYPASS)).toBe(before);
  });

  it('a supplied uuid is the key', async () => {
    const id = '6f9619ff-8b86-4011-b42d-00c04fc964ff';
    const row = await driver.create(object('uuid'), { id, title: 'mine' }, BYPASS);
    expect(String(row.id).toLowerCase()).toBe(id);
  });

  it('[#43023] an upsert is refused and stores nothing, whether or not it has something to match on', async () => {
    for (const shape of ['uuid', 'identity', 'text']) {
      const before = await driver.count(object(shape), {} as never, BYPASS);
      for (const keys of [undefined, ['title']]) {
        await expect(driver.upsert(object(shape), keys ? {} : { title: 'x' }, keys, BYPASS)).rejects.toThrow(/onConflict|upsert/i);
      }
      expect(await driver.count(object(shape), {} as never, BYPASS)).toBe(before);
    }
  });

  it('a numeric key nothing fills in is refused by the database as missing', async () => {
    await expect(driver.create(object('none'), { title: 'x' }, BYPASS)).rejects.toThrow(/NULL/i);
  });
}

if (MSSQL_FEDERATION_CELL.available) {
  describe('[#42787] key forms on a live SQL Server', { timeout: LIVE_CELL_TIMEOUT_MS }, () =>
    declareLiveKeys({ config: () => MSSQL_FEDERATION_CELL.config(), oracle: false }));
} else {
  it.skipIf(!EXPECT_MSSQL_FEDERATION)(`[#42787] key forms: set ${MSSQL_FEDERATION_CELL.env} to run the SQL Server cell`, () => {
    expect.fail(`OS_EXPECT_MSSQL_FEDERATION=1 but ${MSSQL_FEDERATION_CELL.env} is unset`);
  });
}
declareDialectCell(ORACLE_CELL, '[#42787] insert key forms', (cell) => {
  describe('[#42787] key forms on a live Oracle', () => declareLiveKeys({ config: () => cell.config(), oracle: true }));
});
