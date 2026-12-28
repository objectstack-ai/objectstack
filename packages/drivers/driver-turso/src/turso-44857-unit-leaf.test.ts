// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44857, ADR-0170 D3] `TursoDriver` evaluates the unit-grant leaf
 * (`UnitSharedRecordIds`) on BOTH faces: **local** inherits `SqlDriver`'s
 * compile, **remote** compiles it with the transport's own
 * (`RemoteTransport.fixedInnerReadSQL`), from the same predicates. Each face
 * runs the shared case-set (`UNIT_SHARED_RECORD_IDS_CASE_SET.cases`), the
 * predicate update's two statements and its freshness, a unit list longer than
 * one statement binds, and the refusals; the remote face also pins the
 * statement it sends. `turso-fixed-read-leaf-conformance.test.ts` holds the
 * declaration and the first leaf.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import {
  READABLE_IDS_REFUSAL,
  ReadableIds,
  UNIT_SHARED_RECORD_IDS_CASE_SET,
  UnitSharedRecordIds,
  isUnitSharedRecordIds,
  lowerFilterCondition,
  type FilterCondition,
  type FixedReadLeafRow,
} from '@objectstack/spec/data';
import { TursoDriver } from './turso-driver.js';
import { makeLibsqlSqliteStub, type LibsqlSqliteStub } from './libsql-sqlite-stub.testkit.js';

const set = UNIT_SHARED_RECORD_IDS_CASE_SET;
const seamed = (where: unknown): any => lowerFilterCondition(where, { isDatetimeColumn: () => false });

const DOC = 'usrid_doc';
const NOTE = 'usrid_note';
const GRANTS = 'sys_record_share';

const rowsOf = (object: string): readonly FixedReadLeafRow[] => set.tables.find((t) => t.object === object)!.rows;
const objectOf = (object: string, rows: readonly FixedReadLeafRow[]) => ({
  name: object,
  fields: Object.fromEntries(
    [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => k !== 'id').map((k) => [k, { type: 'string' }]),
  ),
});
const sortedIds = (rows: Array<Record<string, unknown>>): string[] => rows.map((r) => String(r.id)).sort();

const inputs = (units: readonly string[]) =>
  ({ object: DOC, user: 'u-secret-42', recipientType: 'business_unit' as const, organization: 'org_a', units });
const read = (units: readonly string[] = ['bu_east', 'bu_west']) => UnitSharedRecordIds.read(inputs(units));
const write = () => UnitSharedRecordIds.write({ ...inputs(['bu_east', 'bu_west']), accessLevels: ['lvl_edit', 'lvl_full'] });
const holdsWriteForm = (node: unknown): boolean => {
  if (isUnitSharedRecordIds(node)) return node.accessLevels !== undefined;
  if (node === null || typeof node !== 'object') return false;
  return (Array.isArray(node) ? node : Object.values(node)).some(holdsWriteForm);
};

function declareFace(face: 'local' | 'remote'): void {
  describe(`[#44857] TursoDriver, the unit-grant leaf (${face} face)`, () => {
    let driver: TursoDriver;
    let stub: LibsqlSqliteStub | undefined;
    /** A raw statement on the face's own database, outside the driver's doors. */
    let raw: (sql: string, ...args: unknown[]) => Promise<any[]>;

    const insert = (object: string, row: FixedReadLeafRow) => {
      const cols = Object.keys(row);
      return raw(`insert into ${object} (${cols.join(', ')}) values (${cols.map(() => '?').join(', ')})`, ...cols.map((c) => row[c]));
    };
    const seedDocs = async () => {
      await raw(`delete from ${DOC}`);
      for (const r of rowsOf(DOC)) await insert(DOC, r);
    };
    const touched = async () => (await raw(`select id from ${DOC} where label = 'touched'`)).map((r) => String(r.id)).sort();

    beforeAll(async () => {
      const objects = set.tables.map((t) => objectOf(t.object, t.rows));
      if (face === 'remote') {
        stub = makeLibsqlSqliteStub();
        driver = new TursoDriver({ url: 'libsql://unit-shared-record-ids.turso.io', client: stub as never });
        await driver.connect();
        for (const obj of objects) await driver.syncSchema(obj.name, obj);
        raw = async (sql, ...args) => {
          const statement = stub!.raw.prepare(sql);
          if (statement.reader) return statement.all(...args);
          statement.run(...args);
          return [];
        };
      } else {
        driver = new TursoDriver({ url: ':memory:' });
        await driver.initObjects(objects as any);
        const knex = (driver as any).knex;
        raw = async (sql, ...args) => {
          const out = await knex.raw(sql, args);
          return Array.isArray(out) ? out : (out?.rows ?? []);
        };
      }
      expect(driver.transportMode).toBe(face);
      for (const t of set.tables) for (const r of t.rows) await insert(t.object, r);
    }, 60_000);

    afterAll(async () => {
      await driver?.disconnect();
      stub?.close();
    });

    describe('the shared case-set: find, count and aggregate agree', () => {
      for (const c of set.cases) {
        it(c.name, async () => {
          expect(sortedIds(await driver.find(c.object, { where: seamed(c.where()) }, c.options)), c.note).toEqual([...c.expected]);
          expect(await driver.count(c.object, { where: seamed(c.where()) }, c.options), c.note).toBe(c.expected.length);
          const [answer] = await driver.aggregate(
            c.object,
            { where: seamed(c.where()), aggregations: [{ function: 'count', alias: 'n' }] },
            c.options,
          );
          expect(Number((answer as any).n), c.note).toBe(c.expected.length);
        });
      }
    });

    describe("the predicate update's two statements", () => {
      const writeCases = set.cases.filter((c) => holdsWriteForm(c.where()));

      it('the case-set carries write-form cases to run', () => {
        expect(writeCases.length).toBeGreaterThanOrEqual(2);
      });

      for (const c of writeCases) {
        it(`${c.name}: the prior-row read and the write each answer the case's rows`, async () => {
          await seedDocs();
          const where = seamed(c.where());
          expect(sortedIds(await driver.find(c.object, { where }, c.options))).toEqual([...c.expected]);
          await driver.updateMany(c.object, { where }, { label: 'touched' }, c.options);
          expect(await touched()).toEqual([...c.expected]);
          await seedDocs();
        });
      }

      it('freshness: each statement reads the grants as they stand when it runs', async () => {
        await seedDocs();
        const where = () => seamed({ id: { $in: write() } });
        expect(sortedIds(await driver.find(DOC, { where: where() }))).toEqual(['ud2', 'ud8']);
        await insert(GRANTS, { ...rowsOf(GRANTS).find((r) => r.id === 'ug3')!, id: 'ug_fresh', record_id: 'ud9' });
        await raw(`delete from ${GRANTS} where id = 'ug8'`);
        try {
          await driver.updateMany(DOC, { where: where() }, { label: 'touched' });
          expect(await touched()).toEqual(['ud2', 'ud9']);
        } finally {
          await raw(`delete from ${GRANTS} where id = 'ug_fresh'`);
          await insert(GRANTS, rowsOf(GRANTS).find((r) => r.id === 'ug8')!);
          await seedDocs();
        }
      });
    });

    describe('the unit list', () => {
      const units = (n: number) => [...Array.from({ length: n }, (_, i) => `bu_none_${i}`), 'bu_east', 'bu_west'];
      const count = (n: number) => driver.count(DOC, { where: seamed({ id: { $in: read(units(n)) } }) });

      it('of a thousand units answers what the ones that hold a grant answer', async () => {
        expect(await count(1000)).toBe(3);
      });

      // SQLite binds 32,766 values to one statement. The local face sends a long
      // list as one value; the remote compiler still sends one value per unit.
      it('longer than one statement can bind is answered in full or refused, never answered in part', async () => {
        if (face === 'local') expect(await count(33_000)).toBe(3);
        else await expect(count(33_000)).rejects.toThrow();
      });
    });

    if (face === 'remote') {
      it('the statement the transport sends: one subquery, bound inputs, the tenant scope outside it only', async () => {
        const sent: { sql: string; args: unknown[] }[] = [];
        const execute = stub!.execute.bind(stub);
        const spy = vi.spyOn(stub!, 'execute').mockImplementation(async (stmt: any) => {
          if (typeof stmt === 'object' && String(stmt.sql).includes(GRANTS)) sent.push({ sql: stmt.sql, args: [...(stmt.args ?? [])] });
          return execute(stmt);
        });
        try {
          await driver.find(DOC, { where: seamed({ id: { $in: write() } }) }, { tenantId: 'org_a' });
        } finally {
          spy.mockRestore();
        }
        expect(sent).toHaveLength(1);
        expect(sent[0].sql).toContain(
          '"id" IN (SELECT "record_id" FROM "sys_record_share" WHERE "object_name" = ? AND "recipient_type" = ? AND "source" = ? '
          + 'AND "organization_id" = ? AND "recipient_id" IN (?, ?) AND "access_level" IN (?, ?) AND "record_id" IS NOT NULL AND "record_id" <> ?)',
        );
        // The inner read's own organization, and the outer wall's one.
        expect(sent[0].sql.match(/organization_id/g)).toHaveLength(2);
        expect([...sent[0].args].sort()).toEqual(
          ['', 'bu_east', 'bu_west', 'business_unit', DOC, 'lvl_edit', 'lvl_full', 'org_a', 'org_a', 'rule'].sort(),
        );
      });
    }

    describe("refusals: a leaf anywhere but a field's $in comparand", () => {
      const misplaced: [string, string, () => unknown][] = [
        ['under $nin', DOC, () => ({ id: { $nin: read() } })],
        ['as a member of a $in list', DOC, () => ({ id: { $in: [read()] } })],
        ["as $not's operand", DOC, () => ({ $not: read() })],
        ['misplaced inside a composed ReadableIds scope', NOTE, () => ({ record_id: { $in: ReadableIds.compose(ReadableIds.of(DOC), { owner: read() }) } })],
      ];
      for (const [name, object, where] of misplaced) {
        it(`${name}: INTERNAL_ERROR / 500 on find, count and updateMany`, async () => {
          const w = where() as FilterCondition;
          await expect(driver.find(object, { where: w })).rejects.toMatchObject(READABLE_IDS_REFUSAL);
          await expect(driver.count(object, { where: w })).rejects.toMatchObject(READABLE_IDS_REFUSAL);
          await expect(driver.updateMany(object, { where: w }, { label: 'touched' })).rejects.toMatchObject(READABLE_IDS_REFUSAL);
          expect(await touched()).toEqual([]);
        });
      }

      it('names the position and the leaf, never the person or a unit', async () => {
        const err = await driver.find(DOC, { where: { id: { $nin: read() } } as any }).catch((e) => e);
        expect(err.message).toContain('[driver-turso] where.id.$nin holds a UnitSharedRecordIds leaf');
        expect(err.message).not.toMatch(/u-secret-42|bu_east/);
      });
    });
  });
}

declareFace('local');
declareFace('remote');
