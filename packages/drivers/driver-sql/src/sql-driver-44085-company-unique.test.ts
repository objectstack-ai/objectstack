// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `unique: 'company'` on every SQL server (ADR-0120 D1 and D4, the notes of
 * 2026-12-27): one holder per company the record itself names, and the records
 * that name no company are one group of their own.
 *
 * The same cases run on each cell of the dialect matrix. SQLite and PostgreSQL
 * carry the folded company part as an expression, MySQL >= 8.0.13 as a
 * functional key part, MariaDB in a generated column: point
 * `OS_TEST_MYSQL_URL` at each MySQL-family server in turn.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { uniqueViolationIndex } from '@objectstack/types';
import { SqlDriver } from './index.js';
import { enforcedIndexKey, type ManagedDriftEntry, type PhysicalIndex } from './schema-drift.js';
import { asPre18TenantColumn } from './pre-18-tenant-column.testkit.js';
import { DIALECT_CELLS, declareDialectCell } from './live-dialect-matrix.testkit.js';

const TABLE = 'os44085_invoice';
const COMPANY_KEY = `uniq_${TABLE}_organization_id_owning_company_id_code`;
const REFUSED = /UNIQUE constraint failed|duplicate key value|Duplicate entry/;

/** The invoice object with `code` unique in `scope`, as a field or as a declared index. */
const invoice = (
  scope: unknown,
  opts: { tenant?: boolean; long?: boolean; indexes?: unknown[]; company?: boolean } = {},
) => ({
  name: TABLE,
  ...(opts.tenant === false ? { tenancy: { enabled: false } } : {}),
  fields: {
    ...(opts.tenant === false ? {} : { organization_id: { type: 'text', maxLength: 64 } }),
    ...(opts.company === false ? {} : { owning_company_id: { type: 'text', maxLength: 64 } }),
    code: { type: 'text', maxLength: opts.long ? 1024 : 64, ...(scope === undefined ? {} : { unique: scope }) },
    note: { type: 'text', maxLength: 64 },
  },
  ...(opts.indexes ? { indexes: opts.indexes } : {}),
});

for (const cell of DIALECT_CELLS) {
  declareDialectCell(cell, `unique: 'company'`, () => {
    describe(`unique: 'company' (${cell.label})`, () => {
      const drivers: SqlDriver[] = [];
      let errors: string[] = [];

      let dir: string | undefined;
      /** A second driver on the same database is the restart after the edit, so SQLite needs a file. */
      const open = (extra: Record<string, unknown> = {}): SqlDriver => {
        const config = cell.config() as any;
        if (!cell.live) config.connection = { filename: join((dir ??= mkdtempSync(join(tmpdir(), 'os44085-'))), 'app.db') };
        const driver = new SqlDriver({ ...config, ...extra });
        const said = (...args: unknown[]) => void errors.push(args.map(String).join(' '));
        (driver as any).logger = { warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: said };
        drivers.push(driver);
        return driver;
      };

      /** A fresh table under `schema`, on this file's own database. */
      const fresh = async (schema: unknown): Promise<SqlDriver> => {
        errors = [];
        const driver = open();
        await (driver as any).knex.schema.dropTableIfExists(TABLE);
        await driver.initObjects([schema] as any);
        return driver;
      };

      afterEach(async () => {
        for (const d of drivers.splice(0)) await d.disconnect().catch(() => {});
        if (dir) rmSync(dir, { recursive: true, force: true });
        dir = undefined;
      });

      /** `os migrate apply --allow-destructive`: an op the pre-flight blocks is refused all the same. */
      const applyAll = (d: SqlDriver, plan: ManagedDriftEntry[]) => d.applyMigrationEntries(plan, { allowDestructive: true });
      /** What the log says beyond the refused rows themselves (a generated column's driver names each one). */
      const complaints = () => errors.filter((e) => !/duplicate value for the UNIQUE constraint/.test(e));
      const drift = async (d: SqlDriver): Promise<ManagedDriftEntry[]> =>
        (await d.detectManagedDrift()).filter((e) => e.table === TABLE);
      const indexNames = async (d: SqlDriver): Promise<string[]> =>
        [...((await (d as any).getExistingIndexNames(TABLE)) as Set<string>)].filter((n) => n.startsWith('uniq_')).sort();
      const columnsOf = async (d: SqlDriver) => Object.keys(await (d as any).knex(TABLE).columnInfo());

      let serial = 0;
      const row = (company: string | null, code: string, org: string | null = 'org_a') => ({
        id: `r${++serial}`,
        organization_id: org,
        owning_company_id: company,
        code,
      });
      const accepted = async (d: SqlDriver, data: Record<string, unknown>) =>
        expect(await d.create(TABLE, data, { bypassTenantAudit: true } as any)).toBeTruthy();
      const refused = async (d: SqlDriver, data: Record<string, unknown>) =>
        await expect(d.create(TABLE, data, { bypassTenantAudit: true } as any)).rejects.toThrow(REFUSED);

      /** S15 and the empty company, on a table that enforces the scope. */
      const holdsPerCompany = async (d: SqlDriver) => {
        await accepted(d, row('bu_north', 'INV-001'));
        await accepted(d, row('bu_south', 'INV-001')); // another company
        await refused(d, row('bu_north', 'INV-001')); // the same company
        await accepted(d, row('bu_south_branch', 'INV-001')); // a company under it is its own company
        await accepted(d, row(null, 'INV-001')); // no company, beside companies
        await refused(d, row(null, 'INV-001')); // no company is one group
      };

      for (const long of [false, true]) {
        describe(long ? 'over a long text column' : 'over a short column', () => {
          it('a field: one holder per company, one among the records without a company, converged on arrival', async () => {
            const d = await fresh(invoice('company', { long }));
            await holdsPerCompany(d);
            expect(await drift(d)).toEqual([]);
            expect(complaints()).toEqual([]);
            expect(await indexNames(d)).toEqual([COMPANY_KEY]);
            // The refusal names that index: what the engine finds the field by.
            const refusal = await d.create(TABLE, row('bu_north', 'INV-001'), { bypassTenantAudit: true } as any).catch((e) => e);
            expect(uniqueViolationIndex(refusal)).toBe(COMPANY_KEY);
          }, 60_000);

          it('a declared index enforces and names the same key', async () => {
            const d = await fresh(invoice(undefined, { long, indexes: [{ fields: ['code'], unique: 'company' }] }));
            await holdsPerCompany(d);
            expect(await drift(d)).toEqual([]);
            expect(complaints()).toEqual([]);
            expect(await indexNames(d)).toEqual([COMPANY_KEY]);
          }, 60_000);

          for (const from of [true, 'global'] as const) {
            it(`from ${String(from)}: a safe replacement, applied over stored rows, that ends converged`, async () => {
              const before = await fresh(invoice(from, { long }));
              const [old] = await indexNames(before);
              await accepted(before, row('bu_north', 'INV-001'));
              await refused(before, row('bu_south', 'INV-001'));

              const d = open();
              await d.initObjects([invoice('company', { long })] as any);
              const plan = await drift(d);
              expect(plan.map((e) => [e.op.type, e.category])).toEqual([['replace_unique_index', 'safe']]);
              const { applied, skipped } = await d.applyMigrationEntries(plan);
              expect([applied.length, skipped.length]).toEqual([1, 0]);

              expect(old).not.toBe(COMPANY_KEY);
              expect(await indexNames(d)).toEqual([COMPANY_KEY]);
              // Nothing generated for the retired key stays on the table.
              const shadows = (await columnsOf(d)).filter((c) => !['id', 'created_at', 'updated_at', 'organization_id', 'owning_company_id', 'code', 'note'].includes(c));
              expect(shadows.length).toBeLessThanOrEqual(1);
              expect(await drift(d)).toEqual([]);
              await accepted(d, row('bu_south', 'INV-001'));
              await refused(d, row('bu_north', 'INV-001'));
            }, 60_000);
          }

          it('back to the organization: refused while two companies share a number, applied after', async () => {
            const before = await fresh(invoice('company', { long }));
            await accepted(before, row('bu_north', 'INV-001'));
            const extra = row('bu_south', 'INV-001');
            await accepted(before, extra);

            const d = open();
            await d.initObjects([invoice(true, { long })] as any);
            // The company index stays: it is an ordinary extra index until the wider one stands.
            expect(await indexNames(d)).toContain(COMPANY_KEY);
            const blocked = (await drift(d)).find((e) => e.op.type === 'create_index')!;
            expect([blocked.category, typeof blocked.applyLimit]).toEqual(['destructive', 'string']);

            await d.delete(TABLE, extra.id, { bypassTenantAudit: true } as any);
            // Unattended, the wider index is built and the old one stays: it refuses nothing the new one admits.
            await d.applyMigrationEntries(await drift(d));
            await refused(d, row('bu_south', 'INV-001'));
            await applyAll(d, await drift(d));
            expect(await drift(d)).toEqual([]);
            await refused(d, row('bu_south', 'INV-001'));
          }, 60_000);
        });
      }

      it("the three spellings authors have today build the index they built before, and the plan is empty", async () => {
        const key = async (d: SqlDriver) =>
          ((await (d as any).introspectIndexes(TABLE)) as PhysicalIndex[])
            .filter((i) => i.name.startsWith('uniq_'))
            .map((i) => ({ name: i.name, ...enforcedIndexKey(i) }))
            .map(({ name, columns, nullSafeColumns }) => [name, columns, nullSafeColumns ?? []]);
        const org = [[`uniq_${TABLE}_organization_id_code`, ['organization_id', 'code'], []]];
        const all = [[`uniq_${TABLE}_code`, ['code'], []]];
        for (const long of [false, true]) {
          for (const [unique, field, declared] of [[true, org, all], ['organization', org, org], ['global', all, all]] as const) {
            const f = await fresh(invoice(unique, { long }));
            expect([unique, await key(f), await drift(f)]).toEqual([unique, field, []]);
            const i = await fresh(invoice(undefined, { long, indexes: [{ fields: ['code'], unique }] }));
            expect([unique, await key(i), await drift(i)]).toEqual([unique, declared, []]);
          }
        }
      }, 120_000);

      it('needs no tenant column: the company part leads the key', async () => {
        const d = await fresh(invoice('company', { tenant: false }));
        const strip = (r: Record<string, unknown>) => {
          delete r.organization_id;
          return r;
        };
        await accepted(d, strip(row('bu_north', 'INV-001')));
        await accepted(d, strip(row('bu_south', 'INV-001')));
        await refused(d, strip(row('bu_north', 'INV-001')));
        await accepted(d, strip(row(null, 'INV-001')));
        await refused(d, strip(row(null, 'INV-001')));
        expect(await indexNames(d)).toEqual([`uniq_${TABLE}_owning_company_id_code`]);
        expect(await drift(d)).toEqual([]);
      }, 60_000);

      it('two organizations keep their own numbers', async () => {
        const d = await fresh(invoice('company'));
        await accepted(d, row(null, 'INV-001', 'org_a'));
        await accepted(d, row(null, 'INV-001', 'org_b'));
        await refused(d, row(null, 'INV-001', 'org_b'));
      }, 60_000);

      it('an index the author named is rebuilt under its name, never unattended, and probed', async () => {
        const named = (unique: unknown) => invoice(undefined, { indexes: [{ name: 'uq_invoice_code', fields: ['code'], unique }] });
        const before = await fresh(named('organization'));
        await accepted(before, row('bu_north', 'INV-001'));

        const d = open({ autoMigrate: 'safe' });
        await d.initObjects([named('company')] as any);
        let plan = await drift(d);
        expect(plan.map((e) => [e.op.type, e.category, e.applyLimit])).toEqual([['recreate_index', 'destructive', undefined]]);
        await refused(d, row('bu_south', 'INV-001')); // the old rule still stands
        expect((await d.applyMigrationEntries(plan)).applied).toHaveLength(0);
        expect((await applyAll(d, plan)).applied).toHaveLength(1);
        expect(await drift(d)).toEqual([]);
        await accepted(d, row('bu_south', 'INV-001'));

        // The way back meets what the company scope admitted, and leaves the index alone.
        const back = open();
        await back.initObjects([named('organization')] as any);
        plan = await drift(back);
        expect(plan.map((e) => [e.op.type, e.category, typeof e.applyLimit])).toEqual([['recreate_index', 'destructive', 'string']]);
        expect((await applyAll(back, plan)).applied).toHaveLength(0);
        await refused(back, row('bu_north', 'INV-001'));
        await accepted(back, row('bu_west', 'INV-001'));
      }, 60_000);

      describe('an index that lists the company column', () => {
        const listing = (unique: unknown) => invoice(undefined, { indexes: [{ fields: ['owning_company_id', 'code'], unique }] });

        it("true → 'company' tightens: blocked on two records without a company, applied once they differ", async () => {
          const before = await fresh(listing('organization'));
          await accepted(before, row(null, 'INV-001'));
          const extra = row(null, 'INV-001');
          await accepted(before, extra); // the raw column exempts them

          const d = open();
          await d.initObjects([listing('company')] as any);
          const [blocked, ...rest] = await drift(d);
          expect(rest).toEqual([]);
          expect([blocked!.op.type, blocked!.category, typeof blocked!.applyLimit]).toEqual(['recreate_index', 'destructive', 'string']);
          expect((await applyAll(d, [blocked!])).applied).toHaveLength(0);

          await d.update(TABLE, extra.id, { code: 'INV-002' }, { bypassTenantAudit: true } as any);
          const plan = await drift(d);
          expect(plan.map((e) => [e.op.type, e.category])).toEqual([['recreate_index', 'safe']]);
          expect((await d.applyMigrationEntries(plan)).applied).toHaveLength(1);
          expect(await drift(d)).toEqual([]);
          await refused(d, row(null, 'INV-001'));
        }, 60_000);

        it("'company' → 'organization' is a relaxation, says what it stops constraining, and is never unattended", async () => {
          const before = await fresh(listing('company'));
          await accepted(before, row(null, 'INV-001'));

          const d = open({ autoMigrate: 'safe' });
          await d.initObjects([listing('organization')] as any);
          const plan = await drift(d);
          expect(plan.map((e) => [e.op.type, e.category, e.applyLimit])).toEqual([['recreate_index', 'destructive', undefined]]);
          expect(plan[0]!.message).toMatch(/relaxation.*without a company are then no longer constrained/s);
          await refused(d, row(null, 'INV-001'));
          expect((await applyAll(d, plan)).applied).toHaveLength(1);
          expect(await drift(d)).toEqual([]);
          await accepted(d, row(null, 'INV-001'));
        }, 60_000);
      });

      it("a rebuild that fails after the drop puts the previous key back and says so", async () => {
        const named = (unique: unknown) => invoice(undefined, { indexes: [{ name: 'uq_invoice_code', fields: ['code'], unique }] });
        const before = await fresh(named('organization'));
        await accepted(before, row('bu_north', 'INV-001'));
        const d = open();
        await d.initObjects([named('company')] as any);
        const plan = await drift(d);
        const real = (d as any).syncDeclaredIndexes.bind(d);
        let calls = 0;
        (d as any).syncDeclaredIndexes = async (...args: unknown[]) => {
          if (++calls === 1) throw new Error('disk full');
          return real(...args);
        };
        errors = [];
        await applyAll(d, plan).catch(() => undefined);
        expect(errors.join('\n')).toMatch(/restored the previous one, so the scope metadata declares now is NOT enforced yet/);
        await refused(d, row('bu_south', 'INV-001'));
      }, 60_000);

      it('without a company column nothing is built in its place, and the log says so', async () => {
        const d = await fresh(invoice('company', { company: false }));
        expect(await indexNames(d)).toEqual([]);
        expect(errors.join('\n')).toMatch(/owning_company_id/);
        expect(errors.join('\n')).toMatch(/NOT enforced/);
      }, 60_000);

      it('an organization-wide index of the 18.0 form is replaced only where the database is certified', async () => {
        const before = await fresh(invoice(undefined));
        await asPre18TenantColumn(before, TABLE);
        const oldName = `uniq_${TABLE}_organization_id_code`;
        await (before as any).syncDeclaredIndexes(
          TABLE,
          [{ name: oldName, fields: ['organization_id', 'code'], unique: true, nullSafeColumns: ['organization_id'] }],
          new Set(await columnsOf(before)),
        );
        const d = open();
        await d.initObjects([invoice('company')] as any);
        // Not certified: the old rule is kept, and never offered as an orphan. A server without
        // functional key parts never held that form: its index is the plain composite, a safe replacement.
        const plain = (await drift(d)).some((e) => e.op.type === 'replace_unique_index');
        if (!plain) expect((await drift(d)).filter((e) => 'dropIndexNames' in e.op || e.op.type === 'drop_index')).toEqual([]);
        expect(await indexNames(d)).toContain(oldName);
      }, 60_000);
    });
  });
}
