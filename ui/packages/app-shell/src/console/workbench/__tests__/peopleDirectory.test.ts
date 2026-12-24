// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What the people directory asks the server (`peopleDirectory.ts`): who may be
 * listed, which fields are requested, and that search and paging are the
 * server's to do.
 */

import { describe, expect, it, vi } from 'vitest';
import { isFilterAST, parseFilterAST } from '@objectstack/spec/data';
import {
  PEOPLE_PAGE,
  PERSON_FIELDS,
  readDirectoryScope,
  readPeople,
  readPerson,
  readUnitCounts,
  readUnits,
  unitPath,
  unitTree,
  unitsUnder,
  type DirectoryScope,
  type DirectoryUnit,
} from '../peopleDirectory';

const unit = (id: string, name: string, parentId?: string, active = true): DirectoryUnit => ({
  id,
  name,
  active,
  ...(parentId ? { parentId } : {}),
});
const UNITS = [
  unit('hq', 'Head Office'),
  unit('sales', 'Sales', 'hq'),
  unit('east', 'East Region', 'sales'),
  unit('rd', 'Research', 'hq'),
];
const SCOPE: DirectoryScope = { operator: 'nin', ids: ['customer'] };
const directory = { scope: SCOPE, units: UNITS, withheld: new Set<string>() };

function source(answer: unknown = { data: [], total: 0 }) {
  return { find: vi.fn().mockResolvedValue(answer), aggregate: vi.fn() };
}
/** The one read's parameters. */
const asked = (s: ReturnType<typeof source>) => s.find.mock.calls[0][1] as Record<string, any>;

/** A server of this many people, holding these memberships of the organization. */
function membershipServer(servedPeople: number, members: Array<{ user_id: string; role: string }>) {
  return {
    find: vi.fn(async (object: string, p: Record<string, any>) => {
      if (object === 'sys_user') return { data: [{ id: 'x' }], total: servedPeople };
      const external = (p.$filter ?? []).some((node: unknown[]) => node[1] === 'contains');
      const rows = external ? members.filter((row) => row.role.includes('external')) : members;
      return { data: rows.slice(p.$skip ?? 0, (p.$skip ?? 0) + p.$top), total: rows.length };
    }),
  };
}

describe('whom the directory may list', () => {
  const MEMBERS = [
    { user_id: 'm1', role: 'owner' },
    { user_id: 'c1', role: 'external' },
    { user_id: 'c2', role: 'member, external' },
    // Not that role: a custom role whose name merely contains the word.
    { user_id: 'm2', role: 'external_auditor' },
  ];

  it('leaves out the external members of the active organization', async () => {
    const s = membershipServer(4, MEMBERS);
    expect(await readDirectoryScope(s, 'org1')).toEqual({ operator: 'nin', ids: ['c1', 'c2'] });
    const reads = s.find.mock.calls.filter(([object]) => object === 'sys_member');
    expect(reads).toHaveLength(2);
    for (const [, p] of reads) expect(p.$filter).toContainEqual(['organization_id', '=', 'org1']);
  });

  it('keeps only the organization members for a reader who is served more people than it has', async () => {
    expect(await readDirectoryScope(membershipServer(5, MEMBERS), 'org1')).toEqual({
      operator: 'in',
      ids: ['m1', 'm2'],
    });
  });

  it('lists nobody when the memberships are not served, rather than people it cannot check', async () => {
    expect(await readDirectoryScope(membershipServer(5, []), 'org1')).toEqual({ operator: 'in', ids: [] });
  });

  it('takes everyone served as a colleague where there are no organizations', async () => {
    expect(await readDirectoryScope(membershipServer(5, []), null)).toEqual({ operator: 'nin', ids: [] });
  });

  it('reads every page of a long membership', async () => {
    const all = Array.from({ length: 1201 }, (_, i) => ({ user_id: `c${i}`, role: 'external' }));
    expect((await readDirectoryScope(membershipServer(1201, all), 'org1')).ids).toHaveLength(1201);
  });

  it('rejects when the membership read is refused, so nobody unchecked is listed', async () => {
    const s = { find: vi.fn().mockRejectedValue(new Error('403')) };
    await expect(readDirectoryScope(s, 'org1')).rejects.toThrow('403');
  });
});

describe('one page of colleagues', () => {
  it('asks for one page, sorted by name, of accounts that are open, human and in scope', async () => {
    const s = source();
    await readPeople(s, directory, {}, 100);
    expect(asked(s)).toMatchObject({ $top: PEOPLE_PAGE, $skip: 100, $orderby: { name: 'asc', id: 'asc' } });
    expect(asked(s).$filter).toEqual([
      'and',
      ['banned', '!=', true],
      ['principal_kind', '!=', 'agent'],
      ['id', 'nin', ['customer']],
    ]);
  });

  it('requests the shown fields and no other, so the phone number never leaves the server', async () => {
    const s = source();
    await readPeople(s, directory, {});
    expect(asked(s).$select).toEqual(PERSON_FIELDS);
    expect([...PERSON_FIELDS].sort()).toEqual([
      'email',
      'id',
      'image',
      'manager_id',
      'name',
      'primary_business_unit_id',
    ]);
  });

  it('draws a field the server withheld as absent, and passes on no field it was not asked for', async () => {
    const s = source({ data: [{ id: 'u1', name: 'Ann', phone_number: '+8613800138000' }], total: 1 });
    expect((await readPeople(s, directory, {})).people).toEqual([{ id: 'u1', name: 'Ann' }]);
  });

  it('names a manager the reader may see, and nobody for one they may not', async () => {
    const s = source({
      data: [
        { id: 'u1', name: 'Ann', manager_id: { id: 'u9', name: 'Zoe' } },
        { id: 'u2', name: 'Bob', manager_id: 'u8' },
      ],
      total: 2,
    });
    const { people } = await readPeople(s, directory, {});
    expect(people.map((p) => p.manager)).toEqual([{ id: 'u9', name: 'Zoe' }, undefined]);
  });

  it('shows no address for an account that was given a placeholder one', async () => {
    const s = source({ data: [{ id: 'u1', name: 'Ann', email: 'u-abc@placeholder.invalid' }], total: 1 });
    expect((await readPeople(s, directory, {})).people[0].email).toBeUndefined();
  });

  it('searches names and addresses with the platform search', async () => {
    const s = source();
    await readPeople(s, directory, { term: ' ann ' });
    expect(asked(s)).toMatchObject({ $search: 'ann', $searchFields: ['name', 'email'] });
  });

  it('lists the people of a department the term names, those under it included', async () => {
    const s = source();
    await readPeople(s, directory, { term: 'sales' });
    expect(asked(s).$search).toBeUndefined();
    expect(asked(s).$filter).toContainEqual([
      'or',
      ['name', 'icontains', 'sales'],
      ['email', 'icontains', 'sales'],
      ['primary_business_unit_id', 'in', ['sales', 'east']],
    ]);
  });

  it('never searches a field the reader may not read: the server would refuse the whole read', async () => {
    const withheld = new Set(['email']);
    const byName = source();
    await readPeople(byName, { ...directory, withheld }, { term: 'ann' });
    expect(asked(byName).$searchFields).toEqual(['name']);
    const byUnit = source();
    await readPeople(byUnit, { ...directory, withheld }, { term: 'sales' });
    expect(JSON.stringify(asked(byUnit).$filter)).not.toContain('email');
  });

  it('cuts to a department with the ones under it, and to a manager', async () => {
    const s = source();
    await readPeople(s, directory, { unitId: 'sales', managerId: 'u9' });
    expect(asked(s).$filter).toContainEqual(['primary_business_unit_id', 'in', ['sales', 'east']]);
    expect(asked(s).$filter).toContainEqual(['manager_id', '=', 'u9']);
  });

  it('lists nobody when nobody is in scope, rather than everybody', async () => {
    const s = source();
    await readPeople(s, { ...directory, units: [], scope: { operator: 'in', ids: [] } }, {});
    expect(asked(s).$filter).toContainEqual(['id', 'in', []]);
  });

  it('writes filters the query protocol accepts', async () => {
    const s = source();
    await readPeople(s, directory, { term: 'sales', unitId: 'rd', managerId: 'u9' });
    expect(isFilterAST(asked(s).$filter)).toBe(true);
    expect(parseFilterAST(asked(s).$filter)).toBeDefined();
  });
});

describe('one colleague by id', () => {
  it('is read under the same rules, so a link cannot open someone the list leaves out', async () => {
    const s = source();
    expect(await readPerson(s, SCOPE, 'customer')).toBeNull();
    expect(asked(s).$filter).toEqual([
      'and',
      ['banned', '!=', true],
      ['principal_kind', '!=', 'agent'],
      ['id', 'nin', ['customer']],
      ['id', '=', 'customer'],
    ]);
  });
});

describe('departments', () => {
  it('reads the names and drops a row that has none', async () => {
    const s = source({
      data: [{ id: 'a', name: 'A', parent_business_unit_id: 'b', active: false }, { id: 'x', name: '' }],
      total: 2,
    });
    expect(await readUnits(s, null)).toEqual([{ id: 'a', name: 'A', parentId: 'b', active: false }]);
    expect(asked(s)).not.toHaveProperty('$filter');
  });

  it("are the active organization's, with those that name none", async () => {
    const s = source();
    await readUnits(s, 'org1');
    expect(asked(s).$filter).toEqual([
      'or',
      ['organization_id', '=', 'org1'],
      ['organization_id', 'is_null', true],
    ]);
  });

  it('offers the open ones as a tree, losing none to a closed or missing parent', () => {
    const tree = unitTree([
      unit('closed', 'Closed', undefined, false),
      unit('orphan', 'Orphan', 'closed'),
      unit('far', 'Far', 'not-served'),
      ...UNITS,
    ]);
    expect(tree.map((node) => node.unit.id)).toEqual(['orphan', 'far', 'hq']);
    expect(tree[2].children.map((node) => node.unit.id)).toEqual(['sales', 'rd']);
  });

  it('survives departments that name each other as parent', () => {
    const loop = [unit('a', 'A', 'b'), unit('b', 'B', 'a')];
    expect(unitTree(loop).map((node) => node.unit.id)).toEqual(['a']);
    expect(unitsUnder(loop, ['a']).sort()).toEqual(['a', 'b']);
    expect(unitPath(loop, 'a')).toEqual(['B', 'A']);
  });

  it('names a department after its parents', () => {
    expect(unitPath(UNITS, 'east')).toEqual(['Head Office', 'Sales', 'East Region']);
  });

  it('counts a department with the ones under it, and asks only for the count', async () => {
    const s = source();
    s.aggregate.mockResolvedValue([
      { primary_business_unit_id: 'sales', people: 2 },
      { primary_business_unit_id: 'east', people: 3 },
    ]);
    const counts = await readUnitCounts(s, directory);
    expect([counts.get('hq'), counts.get('sales'), counts.get('east'), counts.get('rd')]).toEqual([5, 5, 3, 0]);
    expect(s.find).not.toHaveBeenCalled();
  });
});
