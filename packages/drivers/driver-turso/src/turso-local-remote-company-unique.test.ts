// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `unique: 'company'` on both faces of `TursoDriver` (ADR-0120 D1, the note of
 * 2026-12-27): local mode syncs through `SqlDriver`, remote mode through
 * `RemoteTransport`, and the two must build one key, enforce it alike and plan
 * the same step when a scope changes. The remote face is the real
 * `@libsql/client` over an in-memory database, as in
 * `turso-local-remote-declared-index-parity.test.ts`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClient } from '@libsql/client';
import { TursoDriver } from './turso-driver.js';

const TABLE = 'os44085_invoice';
const COMPANY = `uniq_${TABLE}_organization_id_owning_company_id_code`;
const FOLDED = `(organization_id, COALESCE(owning_company_id, '__none__'), code)`;

const invoice = (scope: unknown, opts: { indexes?: unknown[]; company?: boolean } = {}) => ({
  name: TABLE,
  fields: {
    organization_id: { type: 'text', maxLength: 64 },
    ...(opts.company === false ? {} : { owning_company_id: { type: 'text', maxLength: 64 } }),
    code: { type: 'text', maxLength: 64, ...(scope === undefined ? {} : { unique: scope }) },
  },
  ...(opts.indexes ? { indexes: opts.indexes } : {}),
});

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

interface Face {
  driver: TursoDriver;
  errors: string[];
  indexes: () => Promise<Record<string, string>>;
}

async function open(face: 'local' | 'remote'): Promise<Face> {
  const client = face === 'remote' ? createClient({ url: 'file::memory:' }) : undefined;
  const driver = client
    ? new TursoDriver({ url: 'libsql://company-unique.turso.io', client })
    : new TursoDriver({ url: ':memory:' });
  await driver.connect();
  expect(driver.transportMode).toBe(face);
  cleanups.push(() => driver.disconnect());
  const errors: string[] = [];
  const logger = { warn: vi.fn(), info: vi.fn(), debug: vi.fn(), error: (...a: unknown[]) => void errors.push(a.map(String).join(' ')) };
  (driver as any).logger = logger;
  const transport = (driver as any).remoteTransport;
  if (transport) transport.logger = logger;
  const query = async (sql: string): Promise<any[]> =>
    client ? ((await client.execute(sql)).rows as any[]) : ((await driver.execute(sql, [])) as any[]);
  return {
    driver,
    errors,
    /** Unique index name → its key, quotes and doubled spaces removed. */
    indexes: async () =>
      Object.fromEntries(
        (await query(`SELECT name, sql FROM sqlite_master WHERE type = 'index' AND tbl_name = '${TABLE}' AND sql LIKE '%UNIQUE%'`)).map(
          (r) => [String(r.name), String(r.sql).replace(/[`"]/g, '').replace(/^.*? ON \w+\s*/i, '').replace(/\s+/g, ' ').replace(/,\s*/g, ', ')],
        ),
      ),
  };
}

let serial = 0;
const row = (company: string | null, code: string) => ({
  id: `r${++serial}`, organization_id: 'org_a', owning_company_id: company, code,
});

describe.each(['local', 'remote'] as const)("unique: 'company' (%s)", (face) => {
  const accepted = async (f: Face, r: Record<string, unknown>) => expect(await f.driver.create(TABLE, r)).toBeTruthy();
  const refused = async (f: Face, r: Record<string, unknown>) =>
    await expect(f.driver.create(TABLE, r)).rejects.toThrow(/UNIQUE constraint failed/);

  it.each([
    ['a field', invoice('company')],
    ['a declared index', invoice(undefined, { indexes: [{ fields: ['code'], unique: 'company' }] })],
    ['a declared index listing the company', invoice(undefined, { indexes: [{ fields: ['owning_company_id', 'code'], unique: 'company' }] })],
  ])('%s: one holder per company, one among the records without a company', async (_, schema) => {
    const f = await open(face);
    await f.driver.initObjects([schema] as any);
    expect(await f.indexes()).toEqual({ [COMPANY]: FOLDED });
    await accepted(f, row('bu_north', 'INV-001'));
    await accepted(f, row('bu_south', 'INV-001'));
    await refused(f, row('bu_north', 'INV-001'));
    await accepted(f, row('bu_south_branch', 'INV-001'));
    await accepted(f, row(null, 'INV-001'));
    await refused(f, row(null, 'INV-001'));
    expect(await f.driver.detectManagedDrift()).toEqual([]);
    expect(f.errors).toEqual([]);
  });

  it.each([
    [true, `uniq_${TABLE}_organization_id_code`, '(organization_id, code)'],
    ['organization', `uniq_${TABLE}_organization_id_code`, '(organization_id, code)'],
    ['global', `uniq_${TABLE}_code`, '(code)'],
  ])('%s builds the index it built before, and is replaced by the company one: safe, over stored rows', async (from, name, key) => {
    const f = await open(face);
    await f.driver.initObjects([invoice(from)] as any);
    expect(await f.indexes()).toEqual({ [name]: key });
    expect(await f.driver.detectManagedDrift()).toEqual([]);
    await accepted(f, row('bu_north', 'INV-001'));
    await refused(f, row('bu_south', 'INV-001'));

    await f.driver.initObjects([invoice('company')] as any);
    const plan = await f.driver.detectManagedDrift();
    expect(plan.map((e) => [e.op.type, e.category])).toEqual([['replace_unique_index', 'safe']]);
    expect((await f.driver.applyMigrationEntries(plan)).applied).toHaveLength(1);
    expect(await f.indexes()).toEqual({ [COMPANY]: FOLDED });
    expect(await f.driver.detectManagedDrift()).toEqual([]);
    await accepted(f, row('bu_south', 'INV-001'));
    await refused(f, row('bu_north', 'INV-001'));
  });

  it('a named index going back to the organization meets what the company scope admitted, and stays', async () => {
    const named = (unique: unknown) => invoice(undefined, { indexes: [{ name: 'uq_invoice_code', fields: ['code'], unique }] });
    const f = await open(face);
    await f.driver.initObjects([named('company')] as any);
    await accepted(f, row('bu_north', 'INV-001'));
    await accepted(f, row('bu_south', 'INV-001'));
    await f.driver.initObjects([named('organization')] as any);
    const plan = await f.driver.detectManagedDrift();
    expect(plan.map((e) => [e.op.type, e.category])).toEqual([['recreate_index', 'destructive']]);
    expect((await f.driver.applyMigrationEntries(plan, { allowDestructive: true })).applied).toHaveLength(0);
    expect(await f.indexes()).toEqual({ uq_invoice_code: FOLDED });
    await refused(f, row('bu_south', 'INV-001'));
  });

  it('without a company column nothing is built in its place, and the log says so', async () => {
    const f = await open(face);
    await f.driver.initObjects([invoice('company', { company: false })] as any);
    expect(await f.indexes()).toEqual({});
    expect(f.errors.join('\n')).toMatch(/owning_company_id.*NOT enforced|NOT enforced.*owning_company_id/s);
  });
});
