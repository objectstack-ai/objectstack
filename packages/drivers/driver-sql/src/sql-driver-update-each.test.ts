// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44290] `bulkUpdate` writes a whole batch in one statement on PostgreSQL and
 * answers, stores and refuses exactly what one `update` per entry does.
 *
 * Every comparison is made against `update` itself on a second object of the
 * same fields, not against expected values written here, so a value the two
 * would convert differently is a failure whatever the right conversion is.
 *
 * The live cell needs a server (`OS_TEST_POSTGRES_URL`); see
 * `live-dialect-matrix.testkit.ts`.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { SqlDriver } from './sql-driver.js';
import { LIVE_CELL_TIMEOUT_MS, PG_CELL, declareDialectCell, dialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';

const ONE = 'os44290_loop';
const ALL = 'os44290_each';
const ORG = 'os44290_org';
const FIELDS = {
  title: { type: 'text' },
  slot: { type: 'text', unique: 'global' },
  short: { type: 'string', maxLength: 5 },
  amount: { type: 'number' },
  price: { type: 'currency' },
  active: { type: 'boolean' },
  due: { type: 'date' },
  seen: { type: 'datetime' },
  opens: { type: 'time' },
  extra: { type: 'json' },
  tags: { type: 'multiselect', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }] },
};
/** Column types no field declares, as a table that was altered by hand has them. */
const NATIVE = 'add column n_jsonb jsonb, add column n_big bigint, add column n_exact numeric(38,10), add column n_uuid uuid, add column n_ints int[], add column n_texts text[], add column n_stamp timestamp';

const IDS = ['a', 'b', 'c', 'd'];
type Entry = { id: string; data: Record<string, unknown> };
const OPTS = { bypassTenantAudit: true } as never;

/** The statements `run` sent, without the transaction's own. */
async function statementsOf(driver: SqlDriver, run: () => Promise<unknown>): Promise<string[]> {
  const knex = (driver as unknown as { knex: Knex }).knex;
  const seen: string[] = [];
  const note = (q: { sql: string }) => { seen.push(q.sql); };
  knex.on('query', note);
  try {
    await run();
  } finally {
    knex.removeListener('query', note);
  }
  return seen.filter((sql) => !/^(?:begin|commit|rollback|savepoint|release)/i.test(sql));
}

const failure = (run: Promise<unknown>) => run.then(() => { throw new Error('expected a refusal'); }, (e: unknown) => e as any);
const shape = (e: any, object: string) => JSON.parse(JSON.stringify({
  code: e.code, status: e.status, fields: e.fields ?? e.details, message: String(e.message).split(object).join('T').replace(/'\d{4}-\d\d-\d\dT[^']*'/g, 'NOW'),
}));

for (const cell of [dialectCell('sqlite'), PG_CELL]) {
  declareDialectCell(cell, 'bulkUpdate in one statement (#44290)', (c: DialectCell) => {
    describe(`bulkUpdate on ${c.label} (#44290)`, { timeout: LIVE_CELL_TIMEOUT_MS }, () => {
      const isPg = c.id === 'pg';
      let driver: SqlDriver;

      /** The stored rows, read past the driver, without the two stamps. */
      const stored = async (object: string) => {
        const rows: any[] = await (driver as unknown as { knex: Knex }).knex(object).orderBy('id');
        return rows.map(({ created_at: _c, updated_at: _u, ...row }) => row);
      };
      const unstamped = (rows: Record<string, unknown>[]) => rows.map(({ created_at: _c, updated_at: _u, ...row }) => row);

      /** Run `entries` both ways and hold every answer and every stored row against each other. */
      const same = async (entries: Entry[], statements?: number) => {
        const looped: Record<string, unknown>[] = [];
        for (const { id, data } of entries) {
          const row = await driver.update(ONE, id, data, OPTS);
          if (row) looped.push(row);
        }
        let answered: Record<string, unknown>[] = [];
        const sent = await statementsOf(driver, async () => { answered = await driver.bulkUpdate(ALL, entries, OPTS); });
        expect(unstamped(answered)).toEqual(unstamped(looped));
        expect(await stored(ALL)).toEqual(await stored(ONE));
        if (isPg && statements !== undefined) expect(sent).toHaveLength(statements);
        return answered;
      };

      beforeAll(async () => {
        driver = new SqlDriver(c.config());
        for (const t of [ONE, ALL, ORG]) await driver.execute(`drop table if exists ${t}`);
        await driver.initObjects([
          { name: ONE, fields: FIELDS },
          { name: ALL, fields: FIELDS },
          { name: ORG, fields: { organization_id: { type: 'text' }, title: { type: 'text' } } },
        ] as never);
        if (isPg) for (const t of [ONE, ALL]) await driver.execute(`alter table ${t} ${NATIVE}`);
      });

      beforeEach(async () => {
        for (const t of [ONE, ALL]) {
          await driver.deleteMany(t, { where: {} } as never, OPTS);
          await driver.bulkCreate(t, IDS.map((id) => ({ id, title: 'kept', slot: `slot-${id}`, amount: 1, extra: { was: id } })), OPTS);
        }
      });

      afterAll(async () => {
        for (const t of [ONE, ALL, ORG]) await driver.execute(`drop table if exists ${t}`).catch(() => {});
        await driver.disconnect();
      });

      it('stores and answers every declared type as update does', async () => {
        await same([
          { id: 'c', data: { title: 'x', amount: 0.1, price: '12345678901234.56', active: true, due: '2026-12-24', seen: '2026-12-24T03:04:05.678Z', opens: '09:30', extra: { a: [1, null] }, tags: ['a', 'b'] } },
          { id: 'a', data: { title: '', amount: -7, price: 3, active: false, due: new Date('2026-01-02T00:00:00Z'), seen: new Date('2026-01-02T03:04:05Z'), opens: '23:59:59.123', extra: 'text', tags: [] } },
          { id: 'b', data: { title: '?', amount: 1e21, price: null, active: null, due: null, seen: null, opens: null, extra: null, tags: null } },
        ], 2);
      });

      it('takes a column that is null in every entry', async () => {
        const nulls = { title: null, amount: null, price: null, active: null, due: null, seen: null, opens: null, extra: null, tags: null };
        await same([{ id: 'a', data: nulls }, { id: 'b', data: nulls }], 2);
      });

      it('answers in the order asked and leaves out a row that is not there', async () => {
        const answered = await same([
          { id: 'd', data: { title: '4' } },
          { id: 'gone', data: { title: '0' } },
          { id: 'a', data: { title: '1' } },
          { id: 'c', data: { title: '3' } },
        ], 2);
        expect(answered.map((r) => r.id)).toEqual(['d', 'a', 'c']);
      });

      it('applies an id that is named twice in order, so the last value stays', async () => {
        const answered = await same([
          { id: 'a', data: { title: 'first', amount: 5 } },
          { id: 'b', data: { title: 'b' } },
          { id: 'a', data: { title: 'last' } },
        ]);
        expect(answered.map((r) => [r.id, r.title, Number(r.amount)])).toEqual([['a', 'first', 5], ['b', 'b', 1], ['a', 'last', 5]]);
      });

      it('writes only the columns an entry names', async () => {
        // One statement for each set of columns and one read.
        await same([
          { id: 'a', data: { title: 'only title' } },
          { id: 'b', data: { amount: 9, title: undefined } },
          { id: 'c', data: { title: 'only title too' } },
          { id: 'd', data: {} },
        ], 4);
      });

      it('takes the id among the values, and leaves an entry that changes it to update', async () => {
        await same([{ id: 'a', data: { id: 'a', title: 'x' } }, { id: 'b', data: { id: 'b', title: 'y' } }], 2);
        await same([{ id: 'a', data: { id: 'z', title: 'x' } }, { id: 'b', data: { title: 'y' } }]);
      });

      it('leaves the caller\'s entries as they were', async () => {
        const entries = [{ id: 'a', data: { title: 'x', extra: { n: 1 } } }, { id: 'b', data: { title: 'y', extra: { n: 2 } } }];
        const before = structuredClone(entries);
        await driver.bulkUpdate(ALL, entries, OPTS);
        expect(entries).toEqual(before);
      });

      it('stamps updated_at, unless the caller keeps the one it sends', async () => {
        const old = '2001-02-03T04:05:06.000Z';
        const at = (rows: Record<string, unknown>[]) => rows.map((r) => new Date(r.updated_at as string).toISOString());
        const kept = await driver.bulkUpdate(ALL, ['a', 'b'].map((id) => ({ id, data: { title: 'x', updated_at: old } })), { bypassTenantAudit: true, preserveAudit: true } as never);
        expect(at(kept)).toEqual([old, old]);
        const stamped = await driver.bulkUpdate(ALL, ['a', 'b'].map((id) => ({ id, data: { title: 'y', updated_at: old } })), OPTS);
        for (const stamp of at(stamped)) expect(Math.abs(Date.parse(stamp) - Date.now())).toBeLessThan(120_000);
      });

      it('changes and answers no row of another organization', async () => {
        await driver.deleteMany(ORG, { where: {} } as never, OPTS);
        await driver.bulkCreate(ORG, [
          { id: 'mine', organization_id: 'o1', title: 'kept' },
          { id: 'theirs', organization_id: 'o2', title: 'kept' },
          { id: 'moved', organization_id: 'o1', title: 'kept' },
        ], OPTS);
        const answered = await driver.bulkUpdate(ORG, [
          { id: 'theirs', data: { title: 'x', organization_id: 'o1' } },
          { id: 'mine', data: { title: 'x', organization_id: 'o1' } },
          { id: 'moved', data: { title: 'x', organization_id: 'o3' } },
        ], { tenantId: 'o1' } as never);
        expect(answered.map((r) => r.id)).toEqual(['mine']);
        expect((await stored(ORG)).map((r) => [r.id, r.organization_id, r.title])).toEqual([
          ['mine', 'o1', 'x'], ['moved', 'o3', 'x'], ['theirs', 'o2', 'kept'],
        ]);
      });

      it('refuses the batch whole, in the caller\'s transaction too', async () => {
        const clash = [{ id: 'a', data: { slot: 'new' } }, { id: 'b', data: { slot: 'slot-d' } }];
        const before = await stored(ALL);
        const alone = await failure(driver.update(ONE, 'b', { slot: 'slot-d' }, OPTS));
        expect(shape(await failure(driver.bulkUpdate(ALL, clash, OPTS)), ALL)).toEqual(shape(alone, ONE));
        expect(await stored(ALL)).toEqual(before);

        const trx = await driver.beginTransaction();
        await driver.update(ALL, 'c', { title: 'mine' }, { bypassTenantAudit: true, transaction: trx } as never);
        await failure(driver.bulkUpdate(ALL, clash, { bypassTenantAudit: true, transaction: trx } as never));
        await driver.commit(trx);
        expect((await stored(ALL)).map((r) => [r.slot, r.title])).toEqual([
          ['slot-a', 'kept'], ['slot-b', 'kept'], ['slot-c', 'mine'], ['slot-d', 'kept'],
        ]);
      });

      it('hands a unique value on from one row to the next, in the order that allows it', async () => {
        await same([{ id: 'd', data: { slot: 'free' } }, { id: 'c', data: { slot: 'slot-d' } }, { id: 'b', data: { slot: 'slot-c' } }]);
      });

      if (!isPg) return;

      it('sends one write and one read for five hundred rows', async () => {
        const many = Array.from({ length: 1_001 }, (_, i) => `m${i}`);
        await driver.bulkCreate(ALL, many.map((id) => ({ id, title: 'kept', amount: 0 })), OPTS);
        let answered: Record<string, unknown>[] = [];
        const sent = await statementsOf(driver, async () => {
          answered = await driver.bulkUpdate(ALL, many.map((id, i) => ({ id, data: { amount: i } })), OPTS);
        });
        expect(sent.filter((sql) => /^update/i.test(sql))).toHaveLength(3);
        expect(sent.filter((sql) => /^select/i.test(sql))).toHaveLength(3);
        expect(answered.map((r) => [r.id, Number(r.amount)])).toEqual(many.map((id, i) => [id, i]));
      });

      it('converts a value for a column type no field declares as update does', async () => {
        await same([
          { id: 'a', data: { n_jsonb: { b: 1, a: [null, 'x'] }, n_big: '9007199254740993', n_exact: '1234567890123456789012345678.0123456789', n_uuid: 'A0EEBC99-9C0B-4EF8-BB6D-6BB9BD380A11', n_ints: [1, 2], n_texts: ['a,b', '"', null], n_stamp: '2026-12-24 01:02:03.123456' } },
          { id: 'b', data: { n_jsonb: '"text"', n_big: 7, n_exact: 0.1, n_uuid: null, n_ints: [], n_texts: [], n_stamp: null } },
          { id: 'c', data: { n_jsonb: null, n_big: null, n_exact: null, n_uuid: null, n_ints: null, n_texts: null, n_stamp: new Date('2026-12-24T01:02:03Z') } },
        ], 2);
      });

      it.each([
        ['a text over its length', { short: 'too long' }],
        ['a text that is no number', { amount: 'many' }],
        ['a number the column cannot hold', { price: '1e40' }],
        ['a text that is no date', { due: '2026-02-31' }],
        ['a column that is not there', { nowhere: 1 }],
      ])('refuses %s as update does', async (_, bad) => {
        const good = Object.fromEntries(Object.keys(bad).map((k) => [k, null]));
        const alone = await failure(driver.update(ONE, 'b', bad, OPTS));
        const batch = await failure(driver.bulkUpdate(ALL, [{ id: 'a', data: good }, { id: 'b', data: bad }], OPTS));
        // A missing column is refused at the first entry that names it, whose value is null.
        if ('nowhere' in bad) expect({ code: batch.code, status: batch.status }).toEqual({ code: alone.code, status: alone.status });
        else expect(shape(batch, ALL)).toEqual(shape(alone, ONE));
        expect((await stored(ALL))[0]).toMatchObject({ id: 'a', title: 'kept', slot: 'slot-a' });
      });

      it('answers a lost lock as a conflict and does not run the batch again', async () => {
        const holder = await driver.beginTransaction();
        const waiter = await driver.beginTransaction();
        try {
          await driver.update(ALL, 'a', { title: 'held' }, { bypassTenantAudit: true, transaction: holder } as never);
          await waiter.raw(`set local lock_timeout = '200ms'`);
          let error: any;
          const sent = await statementsOf(driver, async () => {
            error = await failure(driver.bulkUpdate(ALL, IDS.map((id) => ({ id, data: { title: 'late' } })), { bypassTenantAudit: true, transaction: waiter } as never));
          });
          expect({ code: error.code, status: error.status }).toEqual({ code: 'LOCK_CONFLICT', status: 409 });
          expect(sent.filter((sql) => /^update/i.test(sql))).toHaveLength(1);
        } finally {
          await driver.rollback(waiter);
          await driver.rollback(holder);
        }
      });
    });
  });
}
