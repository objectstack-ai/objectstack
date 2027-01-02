// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48569] "An own column holds the word, OR the related record's name does", on
 * PostgreSQL: the list and its count test each record against a HASH TABLE of
 * the related ids, however many related records match.
 *
 * PostgreSQL cannot make a join of `a OR field IN (SELECT id …)`, nor of
 * `NOT (field IN (SELECT id …))`. It hashes the ids only while it EXPECTS them to
 * fit in `work_mem` times `hash_mem_multiplier`, and past that it walks the
 * whole list for every record. There, and only there, the subquery carries
 * `COALESCE(id, id) = id`, true for every key, for which the planner has no
 * statistics (`readableIdsSubquery`).
 *
 * The line is crossed here with a small `work_mem` in place of a large table, and
 * what is read is the PLAN, never a duration. The control asks for the plan of
 * the same statement without the predicate: it must be the one that walks the
 * list, or this data proves nothing.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { ReadableIds, lowerFilterCondition } from '@objectstack/spec/data';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';
import { SqlDriver } from './sql-driver.js';

const TICKET = 'arm_ticket';
const PERSON = { arm_person_text: 'text', arm_person_uuid: 'uuid', arm_person_int: 'integer' } as const;
type PersonTable = keyof typeof PERSON;
const COMPANY = 'arm_company';
/** Related records, all but one in ten of which hold the letter. The planner expects many for one letter and few for a long word. */
const MANY = 12_000;
const TICKETS = 2_000;
const TENANT = { tenantId: 'org_a' };

const idSql = (type: 'text' | 'uuid' | 'integer', n: string) =>
  ({ text: `substr(md5('r' || ${n}), 1, 16)`, uuid: `md5('r' || ${n})::uuid`, integer: `${n}` })[type];

const seamed = (where: unknown): any => lowerFilterCondition(where, { isDatetimeColumn: () => false });
const related = (table: string, scope: unknown) => ({ $in: ReadableIds.compose(ReadableIds.of(table), seamed(scope)) });
const named = (table: PersonTable) => ({ [`${table}_id`]: related(table, { name: { $icontains: 'l' } }) });

/** `COALESCE("id", "id") = "id"`, the predicate under test, with the `and` before it. */
const GUARD = / and COALESCE\("id", "id"\) = "id"/g;

describe('[#48569] where the subquery carries the planner predicate', () => {
  const sqlOf = (client: string, where: unknown): string => {
    const driver = new SqlDriver({ client, connection: client === 'better-sqlite3' ? ':memory:' : {}, useNullAsDefault: true } as any);
    const builder = (driver as any).knex(TICKET);
    (driver as any).applyFilters(builder, seamed(where), TENANT);
    return builder.toSQL().sql.replace(/`/g, '"');
  };
  const leaf = { contact: related('p', { name: 'x' }) };
  const IN = '"contact" in (select "id" from "p" where "name" = ?)';
  const GUARDED = '"contact" in (select "id" from "p" where "name" = ? and COALESCE("id", "id") = "id")';

  for (const [name, where, guarded] of [
    ['alone', leaf, 0],
    ['under AND', { $and: [{ subject: 'x' }, leaf] }, 0],
    ['an $or of one arm', { $or: [leaf] }, 0],
    ['an $or with a false arm, which is dropped', { $or: [{ $or: [] }, leaf] }, 0],
    ['beside another arm', { $or: [{ subject: 'x' }, leaf] }, 1],
    ['under AND inside an arm', { $or: [{ subject: 'x' }, { $and: [{ subject: 'y' }, leaf] }] }, 1],
    ['two related arms', { $or: [leaf, leaf] }, 2],
    ['under $not', { $not: leaf }, 1],
  ] as const) {
    it(`PostgreSQL, ${name}: ${guarded} of them`, () => {
      const sql = sqlOf('pg', where);
      expect(sql.split(GUARDED)).toHaveLength(guarded + 1);
      expect(sql.match(GUARD) ?? []).toHaveLength(guarded);
      expect(sql.replace(GUARD, '')).toContain(IN);
    });
    it(`MySQL and SQLite, ${name}: none`, () => {
      const plain = sqlOf('pg', where).replace(GUARD, '');
      expect(sqlOf('better-sqlite3', where)).toBe(plain);
      expect(sqlOf('mysql2', where)).toBe(plain);
    });
  }

  it('a subquery is a statement of its own: a leaf under AND inside it carries none, one beside an arm does', () => {
    // Closed first (`offset 0`), so the predicate does not lower the estimate the inner join is chosen by.
    const inner = (scope: unknown) => sqlOf('pg', { $or: [{ subject: 'x' }, { contact: related('p', scope) }] });
    expect(inner({ company: related('c', { name: 'y' }) })).toContain(
      '"contact" in (select "id" from (select "id" from "p" where "company" in (select "id" from "c" where "name" = ?) offset 0) as "readable" where COALESCE("id", "id") = "id")',
    );
    expect(inner({ $or: [{ name: 'x' }, { company: related('c', { name: 'y' }) }] }).match(GUARD)).toHaveLength(2);
  });
});

function declareBesideAnotherArm(cell: DialectCell): void {
  describe(`[#48569] driver-sql, an own column OR a related record's (${cell.label})`, () => {
    let driver: SqlDriver;
    let knex: Knex;

    /** How the plan of `sql` tests the ids: one entry a subquery. */
    const subplansOf = async (sql: string, bindings: readonly unknown[]): Promise<string[]> =>
      knex.transaction(async (trx) => {
        await trx.raw("set local work_mem = '64kB'");
        await trx.raw('set local hash_mem_multiplier = 2');
        const { rows } = await trx.raw(`explain ${sql.replace(/\$\d+/g, '?')}`, bindings as any[]);
        const filters = rows.map((r: Record<string, string>) => r['QUERY PLAN']).filter((line: string) => /^\s*Filter:.*SubPlan/.test(line));
        return filters.join('\n').match(/(?:hashed )?SubPlan \d+/g)?.map((s: string) => s.replace(/ \d+$/, '')) ?? [];
      });

    /** The one statement `run` sends that reads `table`. */
    const statementOf = async (table: string, run: () => Promise<unknown>): Promise<{ sql: string; bindings: readonly unknown[] }> => {
      const seen: { sql: string; bindings: readonly unknown[] }[] = [];
      const onQuery = (q: { sql: string; bindings?: readonly unknown[] }) => {
        if (q.sql.includes(`from "${table}"`)) seen.push({ sql: q.sql, bindings: q.bindings ?? [] });
      };
      knex.on('query', onQuery);
      try {
        await run();
      } finally {
        knex.removeListener('query', onQuery);
      }
      expect(seen).toHaveLength(1);
      return seen[0];
    };

    const tables = [TICKET, COMPANY, ...Object.keys(PERSON)];
    const drop = async () => {
      for (const table of tables) await driver.execute(`drop table if exists ${table}`).catch(() => {});
    };
    const page = (where: unknown) => driver.find(TICKET, { where: seamed(where), orderBy: [{ field: 'id', order: 'asc' }], limit: 50 }, TENANT);
    const count = (where: unknown) => driver.count(TICKET, { where: seamed(where) }, TENANT);

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      knex = (driver as any).knex;
      await drop();
      const text = { type: 'text' };
      await driver.execute(`create table ${COMPANY} (id text primary key, name text, organization_id text)`);
      await driver.execute(`create table ${TICKET} (id text primary key, subject text, organization_id text, ${Object.entries(PERSON).map(([t, type]) => `${t}_id ${type}`).join(', ')})`);
      for (const [table, type] of Object.entries(PERSON)) {
        await driver.execute(`create table ${table} (id ${type} primary key, name text, company text, organization_id text)`);
        driver.registerExternalObject({ name: table, fields: { name: text, company: text, organization_id: text } } as any);
        // One in ten does not hold the word; one in seven belongs to another tenant.
        await knex.raw(`insert into ${table} select ${idSql(type, 'i')}, case when i % 10 = 0 then 'Jonas' else 'Clara' end, 'c' || i, case when i % 7 = 0 then 'org_b' else 'org_a' end from generate_series(1, ${MANY}) i`);
      }
      driver.registerExternalObject({ name: COMPANY, fields: { name: text, organization_id: text } } as any);
      driver.registerExternalObject({ name: TICKET, fields: { subject: text, organization_id: text, ...Object.fromEntries(Object.keys(PERSON).map((t) => [`${t}_id`, text])) } } as any);
      await knex.raw(`insert into ${COMPANY} select 'c' || i, 'Company ' || i % 5 || ' Ltd', 'org_a' from generate_series(1, ${MANY}) i`);
      // Ticket i names person i, but every eleventh names nobody.
      await knex.raw(`insert into ${TICKET} select 't' || lpad(i::text, 5, '0'), case when i % 50 = 0 then 'solar' else 'noise' end, 'org_a', ${Object.values(PERSON).map((type) => `case when i % 11 = 0 then null else ${idSql(type, 'i')} end`).join(', ')} from generate_series(1, ${TICKETS}) i`);
      for (const table of tables) await knex.raw(`analyze ${table}`);
    }, 60_000);

    afterAll(async () => {
      await drop();
      await driver?.disconnect?.();
    });

    const numbers = Array.from({ length: TICKETS }, (_, k) => k + 1);
    const holds = (i: number) => i % 11 !== 0 && i % 10 !== 0 && i % 7 !== 0;
    const idOf = (i: number) => `t${String(i).padStart(5, '0')}`;

    for (const table of Object.keys(PERSON) as PersonTable[]) {
      const or = { $or: [{ subject: { $icontains: 'l' } }, named(table)] };
      const not = { $not: named(table) };
      for (const [shape, where, admits] of [
        ['$or', or, (i: number) => i % 50 === 0 || holds(i)],
        ['$not', not, (i: number) => !holds(i)],
      ] as const) {
        for (const [door, run] of [['the page', page], ['the count', count]] as const) {
          it(`${table}, ${shape}, ${door}: the ids are hashed, and without the predicate they are not`, async () => {
            const { sql, bindings } = await statementOf(table, () => run(where));
            expect(sql.match(GUARD)).toHaveLength(1);
            expect(await subplansOf(sql, bindings)).toEqual(['hashed SubPlan']);
            expect(await subplansOf(sql.replace(GUARD, ''), bindings)).toEqual(['SubPlan']);
          });
        }
        it(`${table}, ${shape}: the records are the ones the condition names, inside the tenant`, async () => {
          const expected = numbers.filter(admits).map(idOf);
          expect(await count(where)).toBe(expected.length);
          expect((await page(where)).map((r: any) => r.id)).toEqual(expected.slice(0, 50));
        });
      }

      it(`${table}: under AND the statement is a join, as before`, async () => {
        const { sql, bindings } = await statementOf(table, () => count({ $and: [{ subject: { $icontains: 'l' } }, named(table)] }));
        expect(sql).not.toMatch(/COALESCE/);
        expect(await subplansOf(sql, bindings)).toEqual([]);
      });
    }

    it('two relations deep: the inner join is the one chosen without the predicate, and the ids are still hashed', async () => {
      const where = { $or: [{ subject: { $icontains: 'l' } }, { arm_person_text_id: related('arm_person_text', { company: related(COMPANY, { name: { $icontains: 'l' } }) }) }] };
      const { sql, bindings } = await statementOf('arm_person_text', () => count(where));
      const CLOSED = /\(select "id" from (\(select "id" from "arm_person_text" .*) offset 0\) as "readable" where COALESCE\("id", "id"\) = "id"\)/;
      expect(sql).toMatch(CLOSED);
      /** The inner join's kind, and how the ticket's own level tests the ids. */
      const planOf = async (text: string) => {
        const { rows } = await knex.raw(`explain ${text.replace(/\$\d+/g, '?')}`, bindings as any[]);
        const plan = rows.map((r: Record<string, string>) => r['QUERY PLAN']).join('\n');
        return { join: /Nested Loop|Hash Join|Hash Semi Join|Merge Join/.exec(plan)?.[0], hashed: plan.includes('hashed SubPlan') };
      };
      const plain = await planOf(sql.replace(CLOSED, '$1)'));
      expect(plain.join).toMatch(/^Hash/);
      expect(await planOf(sql)).toEqual({ join: plain.join, hashed: true });
      // The control: the predicate beside the inner leaf turns the join into one probe per person, or this data proves nothing.
      expect((await planOf(sql.replace(CLOSED, '$1 and COALESCE("id", "id") = "id")'))).join).toBe('Nested Loop');
    });

    it('a row scope on the related object narrows the arm: two levels, each walled', async () => {
      const scoped = related('arm_person_text', { $and: [{ name: { $icontains: 'l' } }, { company: related(COMPANY, { name: 'Company 1 Ltd' }) }] });
      const where = { $or: [{ subject: { $icontains: 'l' } }, { arm_person_text_id: scoped }] };
      expect(await count(where)).toBe(numbers.filter((i) => i % 50 === 0 || (holds(i) && i % 5 === 1)).length);
    });
  });
}

for (const cell of DIALECT_CELLS.filter((c) => c.id === 'pg')) declareDialectCell(cell, 'an own column OR a related record\'s', declareBesideAnotherArm);
