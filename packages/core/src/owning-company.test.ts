// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import {
  OWNING_COMPANY_CHAIN_MAX_DEPTH,
  judgeOwningCompanies,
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
