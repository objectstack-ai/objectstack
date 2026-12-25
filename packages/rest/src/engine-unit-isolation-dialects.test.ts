// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44872] Work in an engine transaction that locks its record and then reads a
 * second table sees what others have committed there, whatever isolation level
 * the server or the operator has as its default. On MySQL's default a sharing
 * rule created during a save was missed without an error.
 *
 * Through a real `ObjectQL` on real servers, at each way the engine opens a
 * transaction.
 *
 * The cells run where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and are
 * named skips otherwise. ⚠️ No CI job sets them for this package, so CI does not
 * run this file's cells; what CI runs live is the driver's half
 * (`sql-driver-44872-isolation-level.test.ts`), and the engine's request is
 * pinned by `begin-unit.test.ts` in objectql. SQLite has no cell: it has one
 * writer, so the interleaving cannot happen there.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

const RECORD = 'rest_unit_isolation_record_44872';
const RULE = 'rest_unit_isolation_rule_44872';
const SYS = { context: { isSystem: true } } as const;
const silent = { info() {}, warn() {}, debug() {}, error() {} };

type Data = Record<string, unknown>;
type Connection = { query(sql: string, done: (error: unknown) => void): void };

const REPEATABLE_PG = 'set session characteristics as transaction isolation level repeatable read';
const CELLS = [
  { label: 'live mysql, its default', env: 'OS_TEST_MYSQL_URL', client: 'mysql2', session: null },
  { label: 'live postgres, its default', env: 'OS_TEST_POSTGRES_URL', client: 'pg', session: null },
  { label: 'live postgres, configured to repeatable read', env: 'OS_TEST_POSTGRES_URL', client: 'pg', session: REPEATABLE_PG },
] as const;

for (const { label, env, client, session } of CELLS) {
  const connection = process.env[env];
  describe.skipIf(!connection)(`[#44872] an engine transaction reads current rows — ${label}${connection ? '' : ` (skipped: set ${env} to run this cell)`}`, () => {
    let engine: ObjectQL;
    let driver: SqlDriver;
    /** Another server on the same database. */
    let other: SqlDriver;

    const dropTables = async () => {
      for (const table of [RECORD, RULE]) await other.execute(`drop table if exists ${table}`).catch(() => {});
    };

    beforeAll(async () => {
      const afterCreate = (conn: Connection, done: (error: unknown, conn: unknown) => void) =>
        (session ? conn.query(session, (error) => done(error, conn)) : done(null, conn));
      const config = { client, connection, pool: { min: 0, max: 5, afterCreate } };
      driver = new SqlDriver(config as never);
      other = new SqlDriver({ client, connection } as never);
      await dropTables();
      engine = new ObjectQL({ logger: silent } as never);
      engine.registerDriver(driver as never, true);
      await engine.init();
      for (const name of [RECORD, RULE]) {
        engine.registry.registerObject({
          name, label: name, tenancy: { enabled: false }, fields: { title: { name: 'title', type: 'text' } },
        } as never, 'com.objectstack.qa.unit-isolation');
      }
      await engine.syncSchemas();
    });
    beforeEach(async () => {
      for (const table of [RECORD, RULE]) {
        await other.deleteMany(table, { where: {} });
        await other.create(table, { id: 'r1', title: 'old' });
      }
    });
    afterAll(async () => {
      await dropTables();
      await other?.disconnect();
      await engine?.destroy();
    });

    /** What a save does: it has read, another server adds a rule, it writes its record, it reads the rules. */
    const save = async (context: Data) => {
      const options = { context } as never;
      await engine.find(RECORD, { where: { id: 'r1' }, ...(options as object) } as never);
      await other.create(RULE, { id: 'r2', title: 'created meanwhile' });
      await engine.update(RECORD, { id: 'r1', title: 'mine' }, options);
      const rules = (await engine.find(RULE, { where: {}, ...(options as object) } as never)) as Data[];
      return rules.map((rule) => rule.id).sort();
    };
    const system = () => engine.createContext(SYS.context as never);

    it('`engine.transaction()`', async () => {
      expect(await engine.transaction((context: Data) => save(context), SYS.context)).toEqual(['r1', 'r2']);
    });

    it('`ctx.transaction()`', async () => {
      const seen = await system().transaction((ctx: any) => save({ ...SYS.context, transaction: ctx.transactionHandle }));
      expect(seen).toEqual(['r1', 'r2']);
    });

    it('`ctx.beginTransaction()`', async () => {
      const ctx = system();
      const unit = await ctx.beginTransaction();
      try {
        expect(await save({ ...SYS.context, transaction: unit!.handle })).toEqual(['r1', 'r2']);
      } finally {
        await ctx.rollbackTransaction(unit!.handle);
      }
    });
  });
}
