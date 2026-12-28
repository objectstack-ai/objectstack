// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// [#44085, ADR-0120, the note of 2026-12-27 under D1] Which records a company
// cannot take, because it holds their value of a `unique: 'company'` key.

import { describe, expect, it } from 'vitest';
import { CompanyDuplicates, companyUniqueKeysOf } from './company-duplicates.js';

type Row = Record<string, any>;
const EAST = 'bu_east';
const SOUTH = 'bu_south';

const text = { type: 'text' };
const scope = { organization_id: text, owning_company_id: text };
const invoice = { name: 'invoice', fields: { ...scope, number: { ...text, unique: 'company' }, year: text } };

/** Equality and `$in`, as the judge asks; anything else is refused, not answered wrong. */
function matches(row: Row, where: Row, loose = false): boolean {
  const read = (v: unknown) => (loose && typeof v === 'string' ? v.toLowerCase() : v ?? null);
  return Object.entries(where).every(([key, wanted]) => {
    if (key.startsWith('$')) throw new Error(`this stand-in does not know ${key}`);
    if (wanted === null || typeof wanted !== 'object' || wanted instanceof Date) return read(wanted) === read(row[key]);
    if (Object.keys(wanted).join() !== '$in') throw new Error(`this stand-in does not know ${Object.keys(wanted).join()}`);
    return (wanted.$in as unknown[]).some((one) => read(one) === read(row[key]));
  });
}

/** The store as the judge sees it; with `loose` its comparison ignores case. */
function judgeOf(object: unknown, stored: Row[], over: { stored?: boolean; loose?: boolean } = {}) {
  const queries: Row[] = [];
  const judge = new CompanyDuplicates('invoice', object, async (_name, query) => {
    queries.push(query);
    return stored.filter((r) => matches(r, query.where as Row, over.loose)).slice(0, query.limit as number);
  }, over.stored ?? true);
  const ask = async (rows: Row[], companyId = SOUTH) =>
    [...await judge.refusedOf(rows.map((row) => ({ row: { organization_id: 'org_1', ...row }, companyId })))].sort();
  return { judge, ask, queries };
}
const held = (row: Row) => ({ organization_id: 'org_1', owning_company_id: SOUTH, ...row });

describe('[#44085] companyUniqueKeysOf', () => {
  it('reads a field and a declared index, without the organization and the company, each key once', () => {
    expect(companyUniqueKeysOf({
      fields: { ...scope, number: { unique: 'company' }, code: { unique: 'organization' }, tax: { unique: true }, slug: { unique: 'global' }, year: {} },
      indexes: [
        { fields: ['number'], unique: 'company' },
        { fields: ['owning_company_id', 'year', 'code'], unique: 'company' },
        { fields: ['organization_id', 'code', 'year'], unique: 'company' },
        { fields: ['tax', 'year'], unique: 'organization' },
        { fields: ['year'] },
      ],
    })).toEqual([['number'], ['year', 'code']]);
  });

  it('answers none for an object without one, and for no object', () => {
    expect(companyUniqueKeysOf({ fields: { number: { unique: 'organization' } } })).toEqual([]);
    expect(companyUniqueKeysOf(undefined)).toEqual([]);
  });
});

describe('[#44085] CompanyDuplicates', () => {
  it('refuses the record whose value the company holds, and it alone', async () => {
    const { ask } = judgeOf(invoice, [held({ number: 'INV-001' })]);
    expect(await ask([{ id: 'a', number: 'INV-001' }, { id: 'b', number: 'INV-002' }])).toEqual([0]);
  });

  it('compares with the same company of the same organization only', async () => {
    const { ask, queries } = judgeOf(invoice, [
      held({ number: 'INV-001', owning_company_id: EAST }), held({ number: 'INV-001', owning_company_id: null }),
      held({ number: 'INV-001', organization_id: 'org_2' }),
    ]);
    expect(await ask([{ id: 'a', number: 'INV-001' }])).toEqual([]);
    expect(queries).toEqual([{
      where: { owning_company_id: SOUTH, organization_id: 'org_1', number: 'INV-001' }, fields: ['id'], limit: 1,
      context: { isSystem: true, positions: [], permissions: [], tenantId: 'org_1' },
    }]);
  });

  it('of two records with one value that go to one company, the first goes', async () => {
    const { ask } = judgeOf(invoice, []);
    expect(await ask([{ id: 'a', number: 'INV-001' }, { id: 'b', number: 'INV-001' }])).toEqual([1]);
    // It remembers across calls, and per company.
    expect(await ask([{ id: 'c', number: 'INV-001' }])).toEqual([0]);
    expect(await ask([{ id: 'd', number: 'INV-001' }], EAST)).toEqual([]);
  });

  it('a record that does not go takes no value', async () => {
    const two = { name: 'invoice', fields: { ...scope, number: { ...text, unique: 'company' }, ref: { ...text, unique: 'company' } } };
    const { ask } = judgeOf(two, [held({ number: 'INV-001', ref: 'x' })]);
    expect(await ask([{ id: 'a', number: 'INV-001', ref: 'r' }, { id: 'b', number: 'INV-002', ref: 'r' }])).toEqual([0]);
  });

  it('forgets what it let through when told to', async () => {
    const { judge, ask } = judgeOf(invoice, []);
    await ask([{ id: 'a', number: 'INV-001' }]);
    judge.forget();
    expect(await ask([{ id: 'b', number: 'INV-001' }])).toEqual([]);
  });

  it('an index of several columns refuses only where all of them agree', async () => {
    const yearly = { name: 'invoice', fields: { ...scope, number: text, year: text }, indexes: [{ fields: ['year', 'number'], unique: 'company' }] };
    const { ask } = judgeOf(yearly, [held({ number: '1', year: '2025' }), held({ number: '2', year: '2026' })]);
    // One read finds a holder for the crossed pairs too; each record is then asked on its own.
    expect(await ask([{ id: 'a', number: '1', year: '2026' }, { id: 'b', number: '2', year: '2026' }, { id: 'c', number: '2', year: '2025' }])).toEqual([1]);
  });

  it('an empty value, and a record without an organization, are exempt', async () => {
    const { ask, queries } = judgeOf(invoice, [held({ number: null }), held({ number: 'INV-001', organization_id: null })]);
    expect(await ask([{ id: 'a', number: null }, { id: 'b' }, { id: 'c', number: 'INV-001', organization_id: null }])).toEqual([]);
    expect(queries).toEqual([]);
  });

  it('an object without an organization compares by the company alone', async () => {
    const { owning_company_id, number } = invoice.fields;
    const { ask, queries } = judgeOf({ name: 'invoice', fields: { owning_company_id, number } }, [held({ number: 'INV-001' })]);
    expect(await ask([{ id: 'a', number: 'INV-001' }])).toEqual([0]);
    expect(queries[0]!.where).toEqual({ owning_company_id: SOUTH, number: 'INV-001' });
  });

  it('the database compares the values: one that ignores case finds the holder', async () => {
    const { ask } = judgeOf(invoice, [held({ number: 'inv-001' })], { loose: true });
    expect(await ask([{ id: 'a', number: 'INV-001' }, { id: 'b', number: 'INV-002' }])).toEqual([0]);
  });

  it('reads once for a page without a duplicate, and nothing for an object without such a key', async () => {
    const page = judgeOf(invoice, []);
    await page.ask(Array.from({ length: 200 }, (_, i) => ({ id: `r${i}`, number: `INV-${i}` })));
    expect(page.queries).toHaveLength(1);

    const plain = judgeOf({ name: 'invoice', fields: { ...scope, number: text } }, [held({ number: '1' })]);
    expect(await plain.ask([{ id: 'a', number: '1' }, { id: 'b', number: '1' }])).toEqual([]);
    expect(plain.queries).toEqual([]);
    expect([plain.judge.judges, plain.judge.columns]).toEqual([false, []]);
  });

  it('asks the store nothing where no record can be in a company yet', async () => {
    const { ask, queries } = judgeOf(invoice, [], { stored: false });
    expect(await ask([{ id: 'a', number: '1' }, { id: 'b', number: '1' }])).toEqual([1]);
    expect(queries).toEqual([]);
  });
});
