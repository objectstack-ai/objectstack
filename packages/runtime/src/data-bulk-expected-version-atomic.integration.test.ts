// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43693] `expectedVersion` on a row of the per-object bulk doors admits ONE
 * writer, inside the bulk door's own transaction too.
 *
 * `data-expected-version-atomic.integration.test.ts` holds the single-record
 * door to this (#42745). The bulk doors write each row the same way, and
 * `options.atomic: true` puts that write in a transaction. On MySQL
 * (REPEATABLE READ) the transaction's plain reads answer from its snapshot, so
 * once the statement had lost the compare, the check asked again still found
 * the caller's version and the write went through without the condition: the
 * other writer's edit was gone and the answer was a success.
 *
 * The SQLite cell runs everywhere, and pins that case with reads held to the
 * row as it was. The PostgreSQL and MySQL cells make it with two connections;
 * they run where `OS_TEST_POSTGRES_URL` / `OS_TEST_MYSQL_URL` are set and are
 * named skips otherwise.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';

const NOTE = 'os43693_note';
const OBJECT = {
  name: NOTE, label: 'Note', sharingModel: 'public_read_write', tenancy: { enabled: false },
  fields: { title: { type: 'text', label: 'Title' } },
};
const SYSTEM = { isSystem: true } as const;
/** `updated_at` moves at the millisecond: let the clock pass the version just read. */
const tick = () => new Promise((r) => setTimeout(r, 5));

type DriverConfig = ConstructorParameters<typeof SqlDriver>[0];
const CELLS: Array<{ label: string; env: string | null; config: DriverConfig | null }> = [
  { label: 'SQLite', env: null, config: { client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true } },
  { label: 'PostgreSQL', env: 'OS_TEST_POSTGRES_URL', config: process.env.OS_TEST_POSTGRES_URL ? { client: 'pg', connection: process.env.OS_TEST_POSTGRES_URL, pool: { min: 0, max: 10 } } : null },
  { label: 'MySQL', env: 'OS_TEST_MYSQL_URL', config: process.env.OS_TEST_MYSQL_URL ? { client: 'mysql2', connection: process.env.OS_TEST_MYSQL_URL, pool: { min: 0, max: 10 } } : null },
];

for (const { label, env, config } of CELLS) {
  if (!config) {
    describe(`[#43693] a bulk row's version admits one writer (${label})`, () => {
      it.skip(`set ${env} to run this cell`, () => {});
    });
    continue;
  }
  describe(`[#43693] a bulk row's version admits one writer (${label})`, { timeout: 60_000 }, () => {
    let driver: SqlDriver;
    let engine: ObjectQL;
    let door: ObjectStackProtocolImplementation;
    type Knex = { (table: string): any; schema: { dropTableIfExists(t: string): Promise<unknown> } };
    const knex = () => (driver as unknown as { knex: Knex }).knex;

    const boot = async () => {
      driver = new SqlDriver(config);
      await knex().schema.dropTableIfExists(NOTE);
      engine = new ObjectQL();
      engine.registerDriver(driver as never, true);
      await engine.init();
      engine.registry.registerObject(OBJECT as never, 'com.objectstack.qa.os43693');
      await engine.syncSchemas();
      door = new ObjectStackProtocolImplementation(engine as never, () => new Map() as never);
    };
    afterEach(async () => {
      vi.restoreAllMocks();
      try { await knex().schema.dropTableIfExists(NOTE); } finally { await engine.destroy(); }
    });

    const stored = (id: string) => engine.findOne(NOTE, { where: { id }, context: SYSTEM } as never) as Promise<Record<string, any> | null>;
    const seed = async () => {
      const row = await engine.insert(NOTE, { title: 'as read' }, { context: SYSTEM } as never) as { id: string };
      const version = String((await stored(row.id))!.updated_at);
      await tick();
      return { id: row.id, version };
    };
    const code = (r: any) => r.results[0].errors?.[0]?.code ?? 'ok';
    const DOORS = {
      'updateMany': (id: string, title: string, expectedVersion: string, atomic: boolean) =>
        door.updateManyData({ object: NOTE, records: [{ id, data: { title }, expectedVersion }], options: { atomic }, context: SYSTEM } as never),
      'batch update': (id: string, title: string, expectedVersion: string, atomic: boolean) =>
        door.batchData({ object: NOTE, request: { operation: 'update', records: [{ id, data: { title }, expectedVersion }], options: { atomic } }, context: SYSTEM } as never),
      'batch delete': (id: string, _title: string, expectedVersion: string, atomic: boolean) =>
        door.batchData({ object: NOTE, request: { operation: 'delete', records: [{ id, expectedVersion }], options: { atomic } }, context: SYSTEM } as never),
    };

    describe.each([['best effort', false], ['atomic', true]] as const)('%s', (_mode, atomic) => {
      it.each(['updateMany', 'batch update'] as const)('8 parallel %s calls holding one version: one writes, seven conflict', async (name) => {
        await boot();
        for (let round = 0; round < 5; round++) {
          const { id, version } = await seed();
          const answers = await Promise.all([...Array(8).keys()].map((i) => DOORS[name](id, `writer ${i}`, version, atomic)));
          expect(answers.map(code).sort()).toEqual([...Array(7).fill('CONCURRENT_UPDATE'), 'ok']);
          expect((await stored(id))!.title).toBe(`writer ${answers.findIndex((a) => code(a) === 'ok')}`);
        }
      });
    });

    it.each(Object.keys(DOORS) as Array<keyof typeof DOORS>)('atomic %s: an edit landing after the transaction\'s first read of the row is not replaced', async (name) => {
      await boot();
      const { id, version } = await seed();
      if (label === 'SQLite') {
        // One connection serves this cell, so no other writer can land inside
        // the transaction. The edit lands first, and every read of the engine
        // answers the row as it was, as a snapshot does.
        const before = await stored(id);
        await engine.update(NOTE, { id, title: 'other writer' }, { context: SYSTEM } as never);
        const real = engine.findOne.bind(engine);
        vi.spyOn(engine, 'findOne').mockImplementation(((object: string, query: { where?: { id?: unknown } }) =>
          (query?.where?.id === id ? Promise.resolve({ ...before }) : real(object, query as never))) as never);
      } else {
        // The other writer lands between the check's read and the statement.
        const real = engine.findOne.bind(engine);
        let landed = false;
        vi.spyOn(engine, 'findOne').mockImplementation((async (object: string, query: never) => {
          const row = await real(object, query);
          if (!landed) {
            landed = true;
            const later = new Date(Date.now() + 1000);
            await knex()(NOTE).where({ id }).update({ title: 'other writer', updated_at: later });
          }
          return row;
        }) as never);
      }
      const answer = await DOORS[name](id, 'mine', version, true);
      vi.restoreAllMocks();
      expect(answer).toMatchObject({ success: false, succeeded: 0, failed: 1, results: [{ errors: [{ code: 'CONCURRENT_UPDATE', httpStatus: 409 }] }] });
      expect((await stored(id))?.title).toBe('other writer');
    });

    if (label === 'SQLite') {
      // The write without the condition exists for these rows (`settleLostVersion`),
      // and stays open to them inside a transaction.
      it.each([['YYYY-MM-DD HH:MM:SS', '2025-03-04 05:06:07'], ['epoch milliseconds', 1741064767000]])(
        'atomic: a version stored by an old release (%s) is still accepted',
        async (_spelling, raw) => {
          await boot();
          const { id } = await seed();
          await knex()(NOTE).where({ id }).update({ updated_at: raw });
          const read = String((await stored(id))!.updated_at);
          expect(await DOORS.updateMany(id, 'edited', read, true)).toMatchObject({ success: true, succeeded: 1 });
          expect((await stored(id))!.title).toBe('edited');
        },
      );
    }
  });
}
