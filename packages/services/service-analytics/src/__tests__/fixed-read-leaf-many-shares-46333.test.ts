// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46333] A person with very many shared records, on PostgreSQL: a dashboard
 * total tests each record against a HASH TABLE of the shared ids.
 *
 * The native compiler writes the shared-records subquery itself, so the
 * spelling that keeps PostgreSQL hashing (`driver-sql`'s `fixedReadLeafSubquery`,
 * #45995) is stated here too, on PostgreSQL only:
 *
 *   - **text**, every run: PostgreSQL's guard, and every other dialect's as it was;
 *   - **postgres, EXECUTED** where `OS_TEST_POSTGRES_URL` is set, a named skip
 *     otherwise (CI provisions it in the Temporal Conformance job): the plan of
 *     the statement the plugin sends, and the rows the guard admits.
 *
 * The line is crossed with a small `work_mem` in place of a large table, and what
 * is read is the PLAN, never a duration. The control asks for the plan of the same
 * statement with the guard as it was: it must be the one that walks the list, or
 * this data proves nothing.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SharedRecordIds, UnitSharedRecordIds } from '@objectstack/spec/data';
import type { Cube, FilterCondition } from '@objectstack/spec/data';
import type { AnalyticsQuery } from '@objectstack/spec/contracts';

import { AnalyticsServicePlugin } from '../plugin.js';
import type { AnalyticsService } from '../analytics-service.js';
import { compileScopedFilterToSql } from '../read-scope-sql.js';

const DEAL = 'os46333_deal';
/** A few records and every odd grant: blank, NULL, padded, repeated, of no record. */
const ODD = 'os46333_odd';
const GRANTS = 'sys_record_share';
const PERSON = 'person_many';
const UNIT = 'unit_many';

const person = (object: string) => SharedRecordIds.read(object, PERSON);
const unit = (object: string) =>
  UnitSharedRecordIds.read({ object, user: PERSON, recipientType: 'unit_and_subordinates', organization: 'org_a', units: [UNIT] });
/** What the sharing service asks: the caller's own records, or shared with them, or with a unit of theirs. */
const scopeOf = (object: string) =>
  ({ $or: [{ owner_id: PERSON }, { id: { $in: person(object) } }, { id: { $in: unit(object) } }] }) as unknown as FilterCondition;

const NOW = `NULLIF("record_id", '') = "record_id"`;
const BEFORE = `"record_id" <> ''`;

describe('[#46333] the blank-id guard of the shared-records subquery, per dialect', () => {
  const compile = (leaf: unknown, dialect?: string) =>
    compileScopedFilterToSql({ id: { $in: leaf } } as FilterCondition, 't', { object: DEAL, dialect });

  for (const [name, leaf] of [['the person leaf', person(DEAL)], ['the unit leaf', unit(DEAL)]] as const) {
    it(`${name}: PostgreSQL's keeps the ids uncounted, with the same bound values; every other dialect's text is as it was`, () => {
      const plain = compile(leaf);
      expect(plain.sql.endsWith(` AND "record_id" IS NOT NULL AND ${BEFORE})`), plain.sql).toBe(true);

      const pg = compile(leaf, 'postgres');
      expect(pg.sql).toBe(plain.sql.replace(BEFORE, NOW));
      expect(pg.params).toEqual(plain.params);

      for (const dialect of ['sqlite', 'mssql', 'oracle']) expect(compile(leaf, dialect), dialect).toEqual(plain);
      expect(compile(leaf, 'mysql')).toEqual({ ...plain, sql: plain.sql.replaceAll('"', '`') });
    });
  }
});

const PG_URL = process.env.OS_TEST_POSTGRES_URL;

describe.skipIf(!PG_URL)(
  `[#46333] the native statement on live PostgreSQL${PG_URL ? '' : ' (skipped: set OS_TEST_POSTGRES_URL to run this cell)'}`,
  () => {
    const DATABASE = 'os46333_analytics';
    /** Grants per person or unit, and records. At 64 kB the planner stops hashing at about 2,700 text ids. */
    const MANY = 12_000;
    const quiet = { debug() {}, info() {}, warn() {}, error() {}, child() { return quiet; } };
    const CUBE = {
      name: 'deals',
      title: 'Deals',
      sql: DEAL,
      public: true,
      measures: { n: { type: 'count', sql: '*', label: 'n' } },
      dimensions: { stage: { type: 'string', sql: 'stage', label: 'Stage' } },
    } as unknown as Cube;
    const TOTAL = { cube: 'deals', measures: ['n'] } as unknown as AnalyticsQuery;
    const BY_STAGE = { cube: 'deals', measures: ['n'], dimensions: ['stage'] } as unknown as AnalyticsQuery;

    let driver: any;
    let knex: any;
    let service: AnalyticsService;

    const run = async (sql: string, params: readonly unknown[], on: any = knex): Promise<Record<string, any>[]> =>
      (await on.raw(sql.replace(/\$\d+/g, '?'), params)).rows;

    /** How the plan of `sql` tests the ids: one entry a subquery. */
    const subplansOf = (sql: string, params: readonly unknown[]): Promise<string[]> =>
      knex.transaction(async (trx: any) => {
        await trx.raw("set local work_mem = '64kB'");
        await trx.raw('set local hash_mem_multiplier = 2');
        const plan = (await run(`explain ${sql}`, params, trx)).map((r) => String(r['QUERY PLAN']));
        const filter = plan.filter((line) => /^\s*Filter:.*SubPlan/.test(line)).join('\n');
        return (filter.match(/(?:hashed )?SubPlan \d+/g) ?? []).map((s) => s.replace(/ \d+$/, ''));
      });

    /** `query`'s rows, and the one statement the service sent the database for them. */
    const answerOf = async (query: AnalyticsQuery) => {
      const seen: Array<{ sql: string; params: readonly unknown[] }> = [];
      const onQuery = (q: { sql: string; bindings?: readonly unknown[] }) => {
        if (q.sql.includes(GRANTS)) seen.push({ sql: q.sql, params: q.bindings ?? [] });
      };
      knex.on('query', onQuery);
      try {
        const { rows } = await service.query(query, { userId: PERSON } as never);
        expect(seen).toHaveLength(1);
        return { rows, ...seen[0]! };
      } finally {
        knex.removeListener('query', onQuery);
      }
    };

    beforeAll(async () => {
      // A database of its own: `sys_record_share` is a name every live suite shares.
      const admin: any = new SqlDriver({ client: 'pg', connection: PG_URL! } as never);
      await admin.execute(`drop database if exists ${DATABASE}`);
      await admin.execute(`create database ${DATABASE}`);
      await admin.disconnect();
      const url = new URL(PG_URL!);
      url.pathname = `/${DATABASE}`;
      driver = new SqlDriver({ client: 'pg', connection: url.toString() } as never);
      knex = driver.knex;
      const text = { type: 'text', maxLength: 100 };
      const objects = [
        { name: DEAL, label: DEAL, fields: { owner_id: text, stage: text } },
        { name: ODD, label: ODD, fields: { owner_id: text } },
        {
          name: GRANTS,
          label: GRANTS,
          fields: Object.fromEntries(
            ['object_name', 'record_id', 'recipient_type', 'recipient_id', 'access_level', 'source', 'organization_id'].map((f) => [f, text]),
          ),
          // The product's own (`sys-record-share.object.ts`).
          indexes: [{ fields: ['object_name', 'recipient_type', 'recipient_id'] }, { fields: ['object_name', 'record_id'] }],
        },
      ];
      await driver.initObjects(objects);
      await knex.raw(`insert into ${DEAL} (id, owner_id, stage) select 'r' || i, 'someone', 's' || (i % 2) from generate_series(1, ${MANY}) i`);
      const grants = `insert into ${GRANTS} (id, object_name, record_id, recipient_type, recipient_id, access_level, source, organization_id)`;
      for (const [who, kind] of [[PERSON, 'user'], [UNIT, 'unit_and_subordinates']]) {
        await knex.raw(`${grants} select ? || i, ?, 'r' || i, ?, ?, 'read', 'rule', 'org_a' from generate_series(1, ${MANY}) i`, [`${who}_`, DEAL, kind, who]);
        for (const [i, id] of ['a', 'a', '', null, ' b', 'no_record'].entries()) {
          await knex.raw(`${grants} values (?, ?, ?, ?, ?, 'read', 'rule', 'org_a')`, [`odd_${who}_${i}`, ODD, id, kind, who]);
        }
      }
      for (const [id, owner] of [['', 'x'], ['a', 'x'], ['b', 'x'], [' b', 'x'], ['c', PERSON]]) {
        await knex.raw(`insert into ${ODD} (id, owner_id) values (?, ?)`, [id, owner]);
      }
      for (const table of [DEAL, GRANTS]) await knex.raw(`analyze ${table}`);

      // The composition a server has: the plugin asks the "data" engine for the dialect and sends its SQL through it.
      const engine = new ObjectQL({ logger: quiet } as never);
      engine.registerDriver(driver, true);
      await engine.init();
      for (const object of objects) engine.registerObject(object as never);
      const services: Record<string, unknown> = { data: engine };
      const provide = (name: string, svc: unknown) => { services[name] = svc; };
      await new AnalyticsServicePlugin({ cubes: [CUBE], getReadScope: (object) => (object === DEAL ? scopeOf(DEAL) : undefined) }).init({
        getService: (name: string) => services[name],
        registerService: provide,
        replaceService: provide,
        hook() {},
        trigger() {},
        logger: quiet,
      } as never);
      service = services.analytics as AnalyticsService;
    }, 60_000);

    afterAll(async () => {
      await driver?.disconnect?.();
      const admin: any = new SqlDriver({ client: 'pg', connection: PG_URL! } as never);
      await admin.execute(`drop database if exists ${DATABASE}`).catch(() => {});
      await admin.disconnect();
    });

    for (const [name, query, expected] of [
      ['a total', TOTAL, [{ n: MANY }]],
      ['a total by stage', BY_STAGE, [{ stage: 's0', n: MANY / 2 }, { stage: 's1', n: MANY / 2 }]],
    ] as const) {
      it(`${name}: every shared record counts once, the ids of both subqueries are hashed, and with the guard written as \`<>\` they are not`, async () => {
        const { rows, sql, params } = await answerOf(query);
        expect([...rows].sort((a, b) => String(a.stage).localeCompare(String(b.stage)))).toEqual(expected);
        // The native statement: the ObjectQL strategy's comes from the driver, which binds the blank.
        expect(sql.split(NOW)).toHaveLength(3);
        expect(await subplansOf(sql, params)).toEqual(['hashed SubPlan', 'hashed SubPlan']);
        expect(await subplansOf(sql.replaceAll(NOW, BEFORE), params)).toEqual(['SubPlan', 'SubPlan']);
      });
    }

    describe('blank, NULL, padded, repeated and unknown grant ids: the rows are those of the guard written as `<>`', () => {
      for (const [leafName, leaf] of [['person', person(ODD)], ['unit', unit(ODD)]] as const) {
        const shared = { id: { $in: leaf } };
        for (const [name, where, expected] of [
          ['shared', shared, [' b', 'a']],
          ['not shared', { $not: shared }, ['', 'b', 'c']],
          ['shared or owned', { $or: [{ owner_id: PERSON }, shared] }, [' b', 'a', 'c']],
          ['neither shared nor owned', { $not: { $or: [{ owner_id: PERSON }, shared] } }, ['', 'b']],
        ] as const) {
          it(`${leafName}, ${name}`, async () => {
            const { sql, params } = compileScopedFilterToSql(where as unknown as FilterCondition, ODD, { object: ODD, dialect: driver.dialectName });
            expect(sql).toContain(NOW);
            const idsBy = async (clause: string) => (await run(`select "id" from "${ODD}" where ${clause}`, params)).map((r) => String(r.id)).sort();
            expect(await idsBy(sql)).toEqual(expected);
            expect(await idsBy(sql.replaceAll(NOW, BEFORE))).toEqual(expected);
          });
        }
      }
    });
  },
);
