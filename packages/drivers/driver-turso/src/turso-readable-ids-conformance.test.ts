// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0139 D3, plan row E3] `TursoDriver` compiles the composed `ReadableIds`
 * leaf on BOTH faces, and refuses an uncomposed one with D3's envelope:
 *
 * - **local** inherits `SqlDriver`'s compile (`readableIdsSubquery`, walled by
 *   `applyTenantScope` with the outer read's options);
 * - **remote** is an independent compiler: `TursoDriver.toRemoteWhere`
 *   resolves the leaf — the parent's table and its tenant wall, compiled by the
 *   same chokepoint — and `RemoteTransport` compiles the semi-join.
 *
 * The shared case-set (`READABLE_IDS_CASES`) runs on each face through the
 * shared lowering a real read passes, then E3's pins on the remote face, the
 * one that inherits nothing.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import {
  READABLE_IDS_CASES,
  READABLE_IDS_CHILD_OBJECT,
  READABLE_IDS_CHILD_ROWS,
  READABLE_IDS_PARENT_OBJECT,
  READABLE_IDS_PARENT_ROWS,
  READABLE_IDS_REFUSAL,
  ReadableIds,
  lowerFilterCondition,
} from '@objectstack/spec/data';
import { TursoDriver } from './turso-driver.js';
import { makeLibsqlSqliteStub, type LibsqlSqliteStub } from './libsql-sqlite-stub.testkit.js';

const seamed = (where: unknown): any => lowerFilterCondition(where, { isDatetimeColumn: () => false });

const PARENT = {
  name: READABLE_IDS_PARENT_OBJECT,
  fields: { owner: { type: 'string' }, organization_id: { type: 'string' } },
};
const CHILD = {
  name: READABLE_IDS_CHILD_OBJECT,
  fields: {
    object_name: { type: 'string' },
    record_id: { type: 'string' },
    label: { type: 'string' },
    organization_id: { type: 'string' },
  },
};
const BIG_PARENT = { ...PARENT, name: 'rid_big_parent' };
const BIG_CHILD = { ...CHILD, name: 'rid_big_child' };
/** Past the 2,000-row window the pre-scan this leaf replaces was capped at. */
const BIG_READABLE = 2_100;
const BIG_UNREADABLE = 50;

const sortedIds = (rows: Array<Record<string, unknown>>): string[] =>
  rows.map((r) => String(r.id)).sort((a, b) => a.localeCompare(b));

type Face = 'local' | 'remote';

function declareFace(face: Face): void {
  describe(`[ADR-0139 D3] TursoDriver — ReadableIds conformance (${face} face)`, () => {
    let driver: TursoDriver;
    let stub: LibsqlSqliteStub | undefined;

    beforeAll(async () => {
      if (face === 'remote') {
        stub = makeLibsqlSqliteStub();
        driver = new TursoDriver({ url: 'libsql://readable-ids.turso.io', client: stub as never });
        await driver.connect();
        expect(driver.transportMode).toBe('remote');
        for (const obj of [PARENT, CHILD, BIG_PARENT, BIG_CHILD]) await driver.syncSchema(obj.name, obj);
      } else {
        driver = new TursoDriver({ url: ':memory:' });
        expect(driver.transportMode).toBe('local');
        await driver.initObjects([PARENT, CHILD, BIG_PARENT, BIG_CHILD]);
      }
      const opts = { bypassTenantAudit: true } as const;
      for (const row of READABLE_IDS_PARENT_ROWS) await driver.create(PARENT.name, { ...row }, opts);
      for (const row of READABLE_IDS_CHILD_ROWS) await driver.create(CHILD.name, { ...row }, opts);
      if (face === 'remote') {
        for (let i = 0; i < BIG_READABLE + BIG_UNREADABLE; i++) {
          const id = `bp${String(i).padStart(5, '0')}`;
          await driver.create(BIG_PARENT.name, {
            id, owner: i < BIG_READABLE ? 'reader' : 'someone_else', organization_id: 'org_a',
          }, opts);
          await driver.create(BIG_CHILD.name, {
            id: `bc${String(i).padStart(5, '0')}`, object_name: BIG_PARENT.name, record_id: id, label: 'x', organization_id: 'org_a',
          }, opts);
        }
      }
    }, 120_000);

    afterAll(async () => {
      await driver?.disconnect();
      stub?.close();
    });

    describe('shared conformance cases', () => {
      for (const c of READABLE_IDS_CASES) {
        if (c.verdict === 'matches') {
          it(c.name, async () => {
            const rows = await driver.find(CHILD.name, { where: seamed(c.where()) }, c.options);
            expect(sortedIds(rows), c.note).toEqual(c.expected);
            expect(await driver.count(CHILD.name, { where: seamed(c.where()) }, c.options), c.note).toBe(c.expected.length);
          });
        } else {
          it(c.name, async () => {
            await expect(driver.find(CHILD.name, { where: seamed(c.where()) }), c.note).rejects.toMatchObject(
              READABLE_IDS_REFUSAL,
            );
          });
        }
      }
    });

    if (face !== 'remote') return;

    describe('E3 pins (remote face)', () => {
      const scoped = () => ({ record_id: { $in: ReadableIds.compose(ReadableIds.of(BIG_PARENT.name), { owner: 'reader' }) } });

      it(`a reader with ${BIG_READABLE} readable candidates gets every visible row, and count equals the rows served`, async () => {
        const rows = await driver.find(BIG_CHILD.name, { where: seamed(scoped()) }, { tenantId: 'org_a' });
        expect(rows).toHaveLength(BIG_READABLE);
        expect(await driver.count(BIG_CHILD.name, { where: seamed(scoped()) }, { tenantId: 'org_a' })).toBe(rows.length);
      });

      it('an unreadable row stays hidden', async () => {
        const rows = await driver.find(BIG_CHILD.name, { where: seamed(scoped()) }, { tenantId: 'org_a' });
        expect(rows.every((r) => Number(String(r.record_id).slice(2)) < BIG_READABLE)).toBe(true);
      });

      it('a deleted parent is excluded', async () => {
        await driver.delete(BIG_PARENT.name, 'bp00000', { bypassTenantAudit: true });
        const rows = await driver.find(BIG_CHILD.name, { where: seamed(scoped()) }, { tenantId: 'org_a' });
        expect(rows).toHaveLength(BIG_READABLE - 1);
        expect(rows.some((r) => r.record_id === 'bp00000')).toBe(false);
        expect(await driver.count(BIG_CHILD.name, { where: seamed(scoped()) }, { tenantId: 'org_a' })).toBe(BIG_READABLE - 1);
      });

      it('aggregate agrees with find', async () => {
        const out = await driver.aggregate(
          BIG_CHILD.name,
          { where: seamed(scoped()), aggregations: [{ function: 'count', alias: 'n' }] },
          { tenantId: 'org_a' },
        );
        expect(Number((out[0] as any).n)).toBe(BIG_READABLE - 1);
      });

      it('the refusal is logged at error once per driver, and every refusal reaches the caller', async () => {
        const error = vi.spyOn((driver as any).logger, 'error');
        const uncomposed = () => ({ record_id: { $in: ReadableIds.of(BIG_PARENT.name) } });
        for (let i = 0; i < 2; i++) {
          await expect(driver.find(BIG_CHILD.name, { where: uncomposed() })).rejects.toMatchObject(READABLE_IDS_REFUSAL);
          await expect(driver.count(BIG_CHILD.name, { where: uncomposed() })).rejects.toMatchObject(READABLE_IDS_REFUSAL);
        }
        // Once for this instance — the shared cases above already refused once.
        expect(error.mock.calls.length).toBeLessThanOrEqual(1);
        error.mockRestore();
      });
    });
  });
}

declareFace('local');
declareFace('remote');

/**
 * A parent in the legacy `namespace__name` form is stored in the table its
 * namespace is dropped from (`StorageNameMapping.resolveTableName`): the name
 * the engine hands this driver for every other read and write of the object
 * (`ObjectQL#resolveObjectName`). The leaf carries the object's NAME; its
 * semi-join addresses that table and walls it with the outer read's tenant, as
 * a CONTROL parent whose name is its table does. The local face inherits
 * `SqlDriver`'s compile; the remote face resolves the leaf itself
 * (`TursoDriver.toRemoteWhere`), and before it named the object as the table,
 * so the statement failed (`no such table`).
 */
function declareLegacyParent(face: Face): void {
  describe(`[ADR-0139 D3] TursoDriver — a ReadableIds parent in the legacy namespace__name form (${face} face)`, () => {
    const LEGACY_TABLE = 'rid_legacy_parent';
    const LEGACY_OBJECT = `rid_ns__${LEGACY_TABLE}`;
    const PLAIN = 'rid_plain_parent';
    const CHILD_TABLE = 'rid_legacy_child';
    const scoped = (parent: string) => seamed({ record_id: { $in: ReadableIds.compose(ReadableIds.of(parent), { owner: 'reader' }) } });
    let driver: TursoDriver;
    let stub: LibsqlSqliteStub | undefined;

    beforeAll(async () => {
      if (face === 'remote') {
        stub = makeLibsqlSqliteStub();
        driver = new TursoDriver({ url: 'libsql://readable-ids-legacy.turso.io', client: stub as never });
        await driver.connect();
        expect(driver.transportMode).toBe('remote');
      } else {
        driver = new TursoDriver({ url: ':memory:' });
        await driver.connect();
        expect(driver.transportMode).toBe('local');
      }
      // The tables as the engine syncs them: `syncSchema(tableName, obj)`, the
      // storage name beside the object as authored.
      const fields = { ...PARENT.fields, amount: { type: 'number' } };
      await driver.syncSchema(LEGACY_TABLE, { name: LEGACY_OBJECT, fields });
      await driver.syncSchema(PLAIN, { name: PLAIN, fields });
      await driver.syncSchema(CHILD_TABLE, { ...CHILD, name: CHILD_TABLE });
      const opts = { bypassTenantAudit: true } as const;
      for (const parent of [LEGACY_TABLE, PLAIN]) {
        await driver.create(parent, { id: 'lp1', owner: 'reader', organization_id: 'org_a', amount: 10 }, opts);
        await driver.create(parent, { id: 'lp2', owner: 'someone_else', organization_id: 'org_a', amount: 1 }, opts);
        await driver.create(parent, { id: 'lp3', owner: 'reader', organization_id: 'org_b', amount: 1 }, opts);
      }
      for (const [i, p] of ['lp1', 'lp2', 'lp3'].entries()) {
        await driver.create(CHILD_TABLE, { id: `lc${i + 1}`, object_name: 'x', record_id: p, label: 'x', organization_id: 'org_a' }, opts);
      }
    });

    afterAll(async () => {
      await driver?.disconnect();
      stub?.close();
    });

    it('find, count and aggregate answer the rows the CONTROL answers', async () => {
      const control = sortedIds(await driver.find(CHILD_TABLE, { where: scoped(PLAIN) }));
      expect(control).toEqual(['lc1', 'lc3']);
      expect(sortedIds(await driver.find(CHILD_TABLE, { where: scoped(LEGACY_OBJECT) }))).toEqual(control);
      expect(await driver.count(CHILD_TABLE, { where: scoped(LEGACY_OBJECT) })).toBe(control.length);
      const out = await driver.aggregate(CHILD_TABLE, { where: scoped(LEGACY_OBJECT), aggregations: [{ function: 'count', alias: 'n' }] });
      expect(Number((out[0] as any).n)).toBe(control.length);
    });

    // The scope compiles against the parent's declared columns, found under its
    // storage name: a text operator over a number column answers the
    // contract's constant there, as it does over the CONTROL, and never a
    // match over the number's text.
    it('the scope compiles against the parent\'s declared columns', async () => {
      const typed = (parent: string) => seamed({ record_id: { $in: ReadableIds.compose(ReadableIds.of(parent), { amount: { $contains: '1' } }) } });
      const control = sortedIds(await driver.find(CHILD_TABLE, { where: typed(PLAIN) }));
      expect(sortedIds(await driver.find(CHILD_TABLE, { where: typed(LEGACY_OBJECT) }))).toEqual(control);
    });

    it('the semi-join is walled with the outer read\'s tenant on the parent\'s table', async () => {
      const wall = { tenantId: 'org_a' };
      expect(sortedIds(await driver.find(CHILD_TABLE, { where: scoped(PLAIN) }, wall))).toEqual(['lc1']);
      expect(sortedIds(await driver.find(CHILD_TABLE, { where: scoped(LEGACY_OBJECT) }, wall))).toEqual(['lc1']);
    });
  });
}

declareLegacyParent('local');
declareLegacyParent('remote');
