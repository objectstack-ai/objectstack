// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45995] A person with very many shared records, on PostgreSQL: the list and
 * its count test each record against a HASH TABLE of the shared ids.
 *
 * PostgreSQL hashes `id IN (SELECT record_id …)` only while it EXPECTS the ids to
 * fit in `work_mem` times `hash_mem_multiplier`. Past that it walks the whole
 * list of ids for every record, and a count over a large table does not come
 * back. The blank-id guard decides what it expects: `record_id <> ''` lets it
 * count the person's grants, and `NULLIF(record_id, '') = record_id`, true for
 * the same rows, does not (`fixedReadLeafSubquery`).
 *
 * The line is crossed here with a small `work_mem` in place of a large table, and
 * what is read is the PLAN, never a duration. The control asks for the plan of
 * the same statement with the guard as it was written before: it must be the one
 * that walks the list, or this data proves nothing.
 *
 * That the two guards admit the same rows is the conformance suite's
 * (`sql-driver-fixed-read-leaf-conformance.test.ts`).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Knex } from 'knex';
import { LONG_LIST_MEMBERS } from '@objectstack/core';
import { SharedRecordIds, UnitSharedRecordIds, lowerFilterCondition } from '@objectstack/spec/data';
import { DIALECT_CELLS, declareDialectCell, type DialectCell } from './live-dialect-matrix.testkit.js';
import { SqlDriver } from './sql-driver.js';

const GRANTS = 'sys_record_share';
/** Managed by the platform, so keyed by text. */
const TEXT = 'many_shares_text';
/** Keyed by another type, whose ids the subquery casts: a table the platform did not make. */
const TYPED = { many_shares_uuid: 'uuid', many_shares_int: 'integer' } as const;
/**
 * Grants per person or unit, and records per table. The planner expects about half
 * of them (it takes the kind and the recipient for independent), and at 64 kB the
 * line is near 2,700 text ids and 4,100 integers.
 */
const MANY = 12_000;

const PERSON = 'person_many';
const UNIT = 'unit_many';

/** The record id number `i` of a table keyed by `type`, as SQL. */
const idSql = (type: 'text' | 'uuid' | 'integer') =>
  ({ text: "substr(md5('r' || i), 1, 16)", uuid: "md5('r' || i)::uuid", integer: 'i' })[type];

const seamed = (where: unknown): any => lowerFilterCondition(where, { isDatetimeColumn: () => false });
/** What the sharing service asks: the caller's own records, or shared with them, or with a unit of theirs. */
const scope = (object: string, units: readonly string[] = [UNIT]) => seamed({
  $or: [
    { owner_id: PERSON },
    { id: { $in: SharedRecordIds.read(object, PERSON) } },
    { id: { $in: UnitSharedRecordIds.read({ object, user: PERSON, recipientType: 'unit_and_subordinates', organization: 'org_a', units }) } },
  ],
});

/** `NULLIF("record_id", $4) = "record_id"`, the guard under test. */
const GUARD = /NULLIF\("record_id", (\$\d+)\) = "record_id"/g;

function declareManyShares(cell: DialectCell): void {
  describe(`[#45995] driver-sql, a person with very many shared records (${cell.label})`, () => {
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

    /** The one statement `run` sends that reads the grants. */
    const statementOf = async (run: () => Promise<unknown>): Promise<{ sql: string; bindings: readonly unknown[] }> => {
      const seen: { sql: string; bindings: readonly unknown[] }[] = [];
      const onQuery = (q: { sql: string; bindings?: readonly unknown[] }) => {
        if (q.sql.includes(GRANTS)) seen.push({ sql: q.sql, bindings: q.bindings ?? [] });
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

    const drop = async () => {
      for (const table of [GRANTS, TEXT, ...Object.keys(TYPED)]) await driver.execute(`drop table if exists ${table}`).catch(() => {});
    };

    beforeAll(async () => {
      driver = new SqlDriver(cell.config());
      knex = (driver as any).knex;
      await drop();
      const text = { type: 'text', maxLength: 100 };
      await driver.initObjects([
        {
          name: GRANTS,
          fields: Object.fromEntries(['object_name', 'record_id', 'recipient_type', 'recipient_id', 'access_level', 'source', 'organization_id'].map((f) => [f, text])),
          indexes: [{ fields: ['object_name', 'recipient_type', 'recipient_id'] }, { fields: ['object_name', 'record_id'] }],
        },
        { name: TEXT, fields: { owner_id: text } },
      ] as any);
      for (const [table, type] of Object.entries(TYPED)) {
        await driver.execute(`create table ${table} (id ${type} primary key, owner_id text)`);
        driver.registerExternalObject({ name: table, fields: { owner_id: text } } as any);
      }
      for (const [table, type] of [[TEXT, 'text'], ...Object.entries(TYPED)] as [string, 'text' | 'uuid' | 'integer'][]) {
        await knex.raw(`insert into ${table} (id, owner_id) select ${idSql(type)}, 'someone' from generate_series(1, ${MANY}) i`);
        for (const [who, kind] of [[PERSON, 'user'], [UNIT, 'unit_and_subordinates']]) {
          await knex.raw(
            `insert into ${GRANTS} (id, object_name, record_id, recipient_type, recipient_id, access_level, source, organization_id)
             select ? || i, ?, (${idSql(type)})::text, ?, ?, 'read', 'rule', 'org_a' from generate_series(1, ${MANY}) i`,
            [`${table}_${who}_`, table, kind, who],
          );
        }
      }
      for (const table of [GRANTS, TEXT, ...Object.keys(TYPED)]) await knex.raw(`analyze ${table}`);
    }, 60_000);

    afterAll(async () => {
      await drop();
      await driver?.disconnect?.();
    });

    for (const table of [TEXT, ...Object.keys(TYPED)]) {
      for (const [door, run] of [
        ['the page', () => driver.find(table, { where: scope(table), orderBy: [{ field: 'id', order: 'asc' }], limit: 50 })],
        ['the count', () => driver.count(table, { where: scope(table) })],
      ] as const) {
        it(`${table}, ${door}: the ids of both subqueries are hashed, and with the guard written as \`<>\` they are not`, async () => {
          const { sql, bindings } = await statementOf(run);
          expect(sql.match(GUARD)).toHaveLength(2);
          expect(await subplansOf(sql, bindings)).toEqual(['hashed SubPlan', 'hashed SubPlan']);
          expect(await subplansOf(sql.replace(GUARD, '"record_id" <> $1'), bindings)).toEqual(['SubPlan', 'SubPlan']);
        });
      }

      it(`${table}: a set of units bound as one value (ADR-0172 D3) leaves both subqueries hashed, and answers the same records`, async () => {
        const units = [UNIT, ...Array.from({ length: LONG_LIST_MEMBERS }, (_, i) => `unit_none_${i}`)];
        const count = () => driver.count(table, { where: scope(table, units) });
        const { sql, bindings } = await statementOf(count);
        expect(sql).toMatch(/"recipient_id" = ANY\(\$\d+\)/);
        expect(await subplansOf(sql, bindings)).toEqual(['hashed SubPlan', 'hashed SubPlan']);
        expect(await count()).toBe(MANY);
      });

      it(`${table}: every shared record is answered once`, async () => {
        expect(await driver.count(table, { where: scope(table) })).toBe(MANY);
      });
    }
  });
}

for (const cell of DIALECT_CELLS.filter((c) => c.id === 'pg')) declareDialectCell(cell, 'a person with very many shared records', declareManyShares);
