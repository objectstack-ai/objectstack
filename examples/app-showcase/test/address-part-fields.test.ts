// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #47728: a list cannot filter by a part of an address, so the field zoo copies
 * the country and the city of `f_address` into fields of their own with a stored
 * `expression`, the pattern `content/docs/data-modeling/formulas.mdx` teaches.
 * The two fields are read off the app's object, over a real engine and a real
 * SQL driver, so an edit that breaks the pattern fails here.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL, backfillStoredExpressions } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import { FieldZoo } from '../src/data/objects/index.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const zoo = FieldZoo.fields as Record<string, Record<string, unknown>>;
const OBJECT = 'address_probe';
const SYSTEM = { context: { userId: 'u_seed', isSystem: true } } as never;
const before = { name: OBJECT, label: 'Probe', fields: { name: { type: 'text', label: 'Name' }, f_address: zoo.f_address } };
const after = { ...before, fields: { ...before.fields, f_address_country: zoo.f_address_country, f_address_city: zoo.f_address_city } };

let engine: ObjectQL | undefined;
afterEach(async () => { await engine?.destroy(); engine = undefined; });

async function boot(def: unknown) {
  const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  await driver.connect();
  const ql = (engine = new ObjectQL());
  ql.registerDriver(driver as never, true);
  await ql.init();
  const declare = async (object: unknown) => {
    ql.registry.registerObject(object as never, 'app:probe', 'probe');
    await ql.syncSchemas();
  };
  await declare(def);
  await installDefaultOrganization(ql);
  return { ql, declare };
}

const PARIS = { city: ' Paris ', country: 'France', countryCode: 'FR' };
const names = (rows: unknown) => (rows as Array<{ name: string }>).map((row) => row.name).sort();

describe('the field zoo copies the country and city of its address (#47728)', () => {
  it('filters and groups by them, whatever the caller sends for them', async () => {
    const { ql } = await boot(after);
    await ql.insert(OBJECT, { name: 'a', f_address: PARIS, f_address_country: 'DE' }, SYSTEM);
    await ql.insert(OBJECT, { name: 'b', f_address: { ...PARIS, city: 'Paris' } }, SYSTEM);
    await ql.insert(OBJECT, { name: 'c', f_address: { city: 'Oslo', country: 'Norway', countryCode: 'NO' } }, SYSTEM);

    expect(names(await ql.find(OBJECT, { where: { f_address_country: 'FR' } }))).toEqual(['a', 'b']);
    expect(names(await ql.find(OBJECT, { where: { f_address_city: 'Paris' } }))).toEqual(['a', 'b']);
    const groups = await ql.aggregate(OBJECT, {
      groupBy: ['f_address_country'],
      aggregations: [{ function: 'count', alias: 'n' }],
    } as never) as Array<{ f_address_country: string; n: number }>;
    expect(Object.fromEntries(groups.map((g) => [g.f_address_country, Number(g.n)]))).toEqual({ FR: 2, NO: 1 });
  });

  it('follows the address when it changes, and is empty without the part', async () => {
    const { ql } = await boot(after);
    const row = await ql.insert(OBJECT, { name: 'a', f_address: PARIS }, SYSTEM) as { id: string };
    const read = async () => {
      const [found] = await ql.find(OBJECT, { where: { id: row.id } }) as Array<Record<string, unknown>>;
      return [found!.f_address_country ?? null, found!.f_address_city ?? null];
    };
    expect(await read()).toEqual(['FR', 'Paris']);
    await ql.update(OBJECT, { id: row.id, name: 'renamed' }, SYSTEM);
    expect(await read()).toEqual(['FR', 'Paris']);
    // The name alone: the code is not guessed from it.
    await ql.update(OBJECT, { id: row.id, f_address: { country: 'France' } }, SYSTEM);
    expect(await read()).toEqual([null, null]);
    await ql.update(OBJECT, { id: row.id, f_address: null }, SYSTEM);
    expect(await read()).toEqual([null, null]);
  });

  it('a city that is cleared or blank is empty, as one that is missing: one group', async () => {
    const { ql } = await boot(after);
    for (const [name, f_address] of Object.entries({ cleared: { city: '' }, blank: { city: '  ' }, missing: { country: 'France' } })) {
      await ql.insert(OBJECT, { name, f_address }, SYSTEM);
    }
    const groups = await ql.aggregate(OBJECT, {
      groupBy: ['f_address_city'],
      aggregations: [{ function: 'count', alias: 'n' }],
    } as never) as Array<{ f_address_city: unknown; n: number }>;
    expect(groups.map((g) => [g.f_address_city, Number(g.n)])).toEqual([[null, 3]]);
  });

  it('a record saved before the fields were declared is filled by the backfill', async () => {
    const { ql, declare } = await boot(before);
    await ql.insert(OBJECT, { name: 'old', f_address: PARIS }, SYSTEM);
    await declare(after);
    expect(await ql.find(OBJECT, { where: { f_address_country: 'FR' } })).toHaveLength(0);
    await backfillStoredExpressions(ql as never, { info() {}, warn() {} } as never, { apply: true } as never);
    expect(names(await ql.find(OBJECT, { where: { f_address_country: 'FR', f_address_city: 'Paris' } }))).toEqual(['old']);
  });

  it('a code that is no country code is refused by `valueDomain`', async () => {
    const { ql } = await boot(after);
    await expect(ql.insert(OBJECT, { name: 'a', f_address: { city: 'Paris', countryCode: 'fr' } }, SYSTEM)).rejects.toThrow(/f_address_country|Address Country/);
  });
});
