// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import {
  OWNING_COMPANY_CHAIN_MAX_DEPTH,
  judgeOwningCompanies,
  resolveCoveredCompanies,
  resolveGroupCoverage,
  resolveOwningCompanies,
  type OwningCompanyReader,
  type OwningCompanyUnit,
} from './owning-company.js';

type Row = [id: string, kind: string, parent?: string, organization?: string];

function readerOver(rows: Row[]) {
  const units: OwningCompanyUnit[] = rows.map(([id, kind, parent, organization]) => ({
    id, kind, parent_business_unit_id: parent ?? null, organization_id: organization ?? 'org_1',
  }));
  const reader = {
    companies: vi.fn(async () => units.filter((u) => u.kind === 'company')),
    units: vi.fn(async (ids: ReadonlyArray<string>) => units.filter((u) => ids.includes(u.id))),
  } satisfies OwningCompanyReader;
  return reader;
}

const answer = async (rows: Row[], ...ids: string[]) => Object.fromEntries(await resolveOwningCompanies(ids, readerOver(rows)));

/** A group whose top is typed as a company, as the showcase seed has it. */
const GROUP: Row[] = [
  ['group', 'company'],
  ['finance', 'department', 'group'],
  ['east', 'company', 'group'],
  ['east_sales', 'division', 'east'],
  ['east_team', 'department', 'east_sales'],
  ['regions', 'division', 'group'],
  ['south', 'company', 'regions'],
];

describe('[ADR-0117] which company a unit belongs to', () => {
  it('is the nearest company at or above the unit', async () => {
    expect(await answer(GROUP, 'east_team', 'east_sales', 'east', 'south')).toEqual({
      east_team: 'east', east_sales: 'east', east: 'east', south: 'south',
    });
  });

  it('is nothing under a top unit that has companies below it, whatever its kind', async () => {
    expect(await answer(GROUP, 'finance', 'group', 'regions')).toEqual({ finance: null, group: null, regions: null });
    const division = GROUP.map((r) => (r[0] === 'group' ? ['group', 'division'] : r) as Row);
    expect(await answer(division, 'finance', 'group')).toEqual({ finance: null, group: null });
  });

  it('is the top unit when that is the only company', async () => {
    const single: Row[] = [['acme', 'company'], ['sales', 'department', 'acme'], ['team', 'office', 'sales']];
    expect(await answer(single, 'team', 'acme')).toEqual({ team: 'acme', acme: 'acme' });
  });

  it('a company between the top and another company is an ordinary company', async () => {
    const rows: Row[] = [['group', 'company'], ['east', 'company', 'group'], ['east_sub', 'company', 'east'], ['d', 'department', 'east']];
    expect(await answer(rows, 'd', 'east', 'east_sub')).toEqual({ d: 'east', east: 'east', east_sub: 'east_sub' });
  });

  it('one tree says nothing about the top unit of another', async () => {
    const rows: Row[] = [['a', 'company'], ['a_sub', 'company', 'a'], ['b', 'company'], ['b_dept', 'department', 'b']];
    expect(await answer(rows, 'b_dept', 'a')).toEqual({ b_dept: 'b', a: null });
  });

  it('is nothing for an id with no row, a loop, and a chain past the cap', async () => {
    expect(await answer([['c', 'company'], ['x', 'department', 'y'], ['y', 'department', 'x']], 'gone', 'x')).toEqual({ gone: null, x: null });
    const long: Row[] = [['u0', 'company']];
    for (let i = 1; i <= OWNING_COMPANY_CHAIN_MAX_DEPTH; i++) long.push([`u${i}`, 'department', `u${i - 1}`]);
    expect(await answer(long, `u${OWNING_COMPANY_CHAIN_MAX_DEPTH - 1}`, `u${OWNING_COMPANY_CHAIN_MAX_DEPTH}`)).toEqual({
      [`u${OWNING_COMPANY_CHAIN_MAX_DEPTH - 1}`]: 'u0', [`u${OWNING_COMPANY_CHAIN_MAX_DEPTH}`]: null,
    });
  });

  it('does not climb into another organization', async () => {
    expect(await answer([['c', 'company', undefined, 'org_2'], ['d', 'department', 'c', 'org_1']], 'd')).toEqual({ d: null });
  });

  it('reads once when the organization has no company, and once per level for a whole set', async () => {
    const none = readerOver([['d', 'department']]);
    expect(Object.fromEntries(await resolveOwningCompanies(['d'], none))).toEqual({ d: null });
    expect(none.units).not.toHaveBeenCalled();

    const many = readerOver(GROUP);
    await resolveOwningCompanies(['east_team', 'east_sales', 'finance'], many);
    expect(many.companies).toHaveBeenCalledTimes(1);
    // One read for the three starts, none for the companies, and one for the
    // division between the group and the south company, on the check of the top unit.
    expect(many.units.mock.calls).toEqual([[['east_team', 'east_sales', 'finance']], [['regions']]]);
  });

  it('asks nothing for an empty set', async () => {
    const reader = readerOver(GROUP);
    expect((await resolveOwningCompanies([], reader)).size).toBe(0);
    expect(reader.companies).not.toHaveBeenCalled();
  });
});

describe('[ADR-0117] whether a unit may be a record’s company', () => {
  it('only a unit that is its own answer', async () => {
    const verdicts = await judgeOwningCompanies(['east', 'south', 'group', 'finance', 'gone'], readerOver(GROUP));
    expect(Object.fromEntries(verdicts)).toEqual({ east: true, south: true, group: false, finance: false, gone: false });
  });
});

/** What each unit covers, by id and in order. */
const covers = async (rows: Row[], ...ids: string[]) =>
  Object.fromEntries([...await resolveCoveredCompanies(ids, readerOver(rows))]
    .map(([id, { companies }]) => [id, [...companies].sort()]));

describe('[ADR-0117 D6] which companies a unit covers', () => {
  /** The ruling records' own example: a sales department of East, Suzhou below East, South beside it, the group's finance. */
  const RULED: Row[] = [
    ['group', 'division'],
    ['group_finance', 'department', 'group'],
    ['east', 'company', 'group'],
    ['east_sales', 'department', 'east'],
    ['suzhou', 'company', 'east'],
    ['suzhou_sales', 'department', 'suzhou'],
    ['south', 'company', 'group'],
  ];

  it('the table of the ruling records', async () => {
    expect(await covers(RULED, 'east_sales', 'east', 'suzhou_sales', 'suzhou', 'south', 'group', 'group_finance')).toEqual({
      east_sales: ['east'],
      east: ['east', 'suzhou'],
      suzhou_sales: ['suzhou'],
      suzhou: ['suzhou'],
      south: ['south'],
      group: ['east', 'south', 'suzhou'],
      group_finance: [],
    });
  });

  it('a top unit typed as a company is the group as soon as a company is below it, and is not covered itself', async () => {
    const typed = RULED.map((r) => (r[0] === 'group' ? ['group', 'company'] : r) as Row);
    expect(await covers(typed, 'group', 'group_finance', 'east_sales')).toEqual({
      group: ['east', 'south', 'suzhou'], group_finance: [], east_sales: ['east'],
    });
  });

  it('a company alone in its tree is an ordinary company', async () => {
    const single: Row[] = [['acme', 'company'], ['sales', 'department', 'acme']];
    expect(await covers(single, 'acme', 'sales')).toEqual({ acme: ['acme'], sales: ['acme'] });
  });

  it('a department with a company below it covers that company beside its own', async () => {
    const rows: Row[] = [
      ['group', 'division'], ['regions', 'division', 'group'], ['south', 'company', 'regions'],
      ['east', 'company', 'group'], ['overseas', 'division', 'east'], ['tokyo', 'company', 'overseas'], ['osaka', 'company', 'east'],
    ];
    expect(await covers(rows, 'regions', 'overseas')).toEqual({
      regions: ['south'], overseas: ['east', 'tokyo'],
    });
  });

  it('one tree says nothing about another, and a tree without any company is not the group', async () => {
    const rows: Row[] = [
      ['a', 'division'], ['a_sub', 'company', 'a'], ['b', 'company'], ['b_dept', 'department', 'b'], ['c', 'division'], ['c_dept', 'department', 'c'],
    ];
    expect(await covers(rows, 'a', 'b', 'b_dept', 'c', 'c_dept')).toEqual({
      a: ['a_sub'], b: ['b'], b_dept: ['b'], c: [], c_dept: [],
    });
  });

  it('a unit whose place cannot be told covers nothing', async () => {
    const rows: Row[] = [
      ['c', 'company'],
      ['x', 'department', 'y'], ['y', 'department', 'x'], ['under_loop', 'company', 'x'],
      ['orphan', 'department', 'removed'],
      ['foreign', 'division', undefined, 'org_2'], ['d', 'department', 'foreign', 'org_1'],
    ];
    expect(await covers(rows, 'gone', 'x', 'orphan', 'd')).toEqual({ gone: [], x: [], orphan: [], d: [] });
    // A way up past the cap: the company at its end is not found.
    const long: Row[] = [['u0', 'company']];
    for (let i = 1; i <= OWNING_COMPANY_CHAIN_MAX_DEPTH; i++) long.push([`u${i}`, 'department', `u${i - 1}`]);
    expect(await covers(long, `u${OWNING_COMPANY_CHAIN_MAX_DEPTH - 1}`, `u${OWNING_COMPANY_CHAIN_MAX_DEPTH}`)).toEqual({
      [`u${OWNING_COMPANY_CHAIN_MAX_DEPTH - 1}`]: ['u0'], [`u${OWNING_COMPANY_CHAIN_MAX_DEPTH}`]: [],
    });
  });

  it('agrees with the mark: a unit covers the company its records are marked with', async () => {
    const all = RULED.map(([id]) => id);
    const marks = await resolveOwningCompanies(all, readerOver(RULED));
    const covered = await resolveCoveredCompanies(all, readerOver(RULED));
    for (const [id, company] of marks) {
      if (company !== null) expect(covered.get(id)!.companies.has(company)).toBe(true);
      // No mark: the group's top covers what is below it, the head-office department nothing.
      else expect([...covered.get(id)!.companies].sort()).toEqual(id === 'group' ? ['east', 'south', 'suzhou'] : []);
    }
  });

  it('names the group each unit stands in: the top of its own tree, where a company is below that top', async () => {
    const groupOf = async (rows: Row[], ...ids: string[]) => Object.fromEntries((await resolveGroupCoverage(ids, readerOver(rows))).groupOf);
    expect(await groupOf(RULED, 'east_sales', 'gone')).toEqual({ east_sales: 'group' });
    expect(await groupOf(GROUP, 'finance')).toEqual({ finance: 'group' });
    // A second group, a company alone and a tree without a company, in one organization.
    const more: Row[] = [...GROUP, ['other', 'company'], ['mill', 'company', 'other'], ['solo', 'company'], ['office', 'department', 'solo'], ['club', 'division']];
    expect(await groupOf(more, 'finance', 'mill', 'other', 'office', 'solo', 'club')).toEqual({ finance: 'group', mill: 'other', other: 'other' });
    expect(await groupOf(RULED)).toEqual({});
  });

  it('reads the companies once, and one level at a time for everybody together', async () => {
    const reader = readerOver(RULED);
    await resolveCoveredCompanies(['east_sales', 'suzhou_sales', 'group_finance'], reader);
    expect(reader.companies).toHaveBeenCalledTimes(1);
    expect(reader.units.mock.calls).toEqual([[['east_sales', 'suzhou_sales', 'group_finance']], [['group']]]);

    const idle = readerOver(RULED);
    expect((await resolveCoveredCompanies([], idle)).size).toBe(0);
    expect(idle.companies).not.toHaveBeenCalled();
  });
});
