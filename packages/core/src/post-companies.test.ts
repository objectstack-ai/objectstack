// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import { resolveCompanyCoverages, resolvePostCompanies, type PostCompaniesRequest } from './post-companies.js';
import { isAuthzStoreUnavailableError } from './security/authz-store-unavailable.js';

type Row = Record<string, any>;

const NOW = Date.parse('2026-12-27T12:00:00Z');
const unit = (id: string, kind: string, parent: string | null = null, extra: Row = {}): Row =>
  ({ id, kind, parent_business_unit_id: parent, organization_id: 'org_1', active: true, ...extra });
const member = (business_unit_id: string, extra: Row = {}): Row =>
  ({ user_id: 'zhang', business_unit_id, organization_id: 'org_1', effective_from: null, effective_to: null, ...extra });

const TREE = [
  unit('group', 'division'),
  unit('group_finance', 'department', 'group'),
  unit('east', 'company', 'group'),
  unit('east_sales', 'department', 'east'),
  unit('suzhou', 'company', 'east'),
  unit('south', 'company', 'group'),
  unit('south_sales', 'department', 'south'),
];

/** The engine over fixed rows: equality and `$in` in the condition, and nothing else. */
function engineOver(units: Row[], members: Row[] = []) {
  const tables: Record<string, Row[]> = { sys_business_unit: units, sys_business_unit_member: members };
  const holds = (row: Row, where: Row) => Object.entries(where).every(([key, want]) => {
    if (want === null || typeof want !== 'object') return (row[key] ?? null) === want;
    if (Object.keys(want).join() !== '$in') throw new Error(`unsupported operator in ${JSON.stringify(where)}`);
    return want.$in.includes(row[key]);
  });
  return {
    find: vi.fn(async (object: string, query: any): Promise<Row[]> => tables[object]!.filter((row) => holds(row, query.where))
      .map((row) => Object.fromEntries(['id', ...query.fields].map((field) => [field, row[field]])))),
  };
}

/** What a post at each place covers; `null` is a post without a unit. */
async function ask(engine: any, places: Array<string | null>, extra: Partial<PostCompaniesRequest> = {}) {
  const answer = await resolvePostCompanies(engine, {
    userId: 'zhang', organizationId: 'org_1', posts: places.map((at) => ({ unit: at })), nowMs: NOW, ...extra,
  });
  return places.map((at) => [...answer.of({ unit: at }).companies].sort());
}

describe('[ADR-0117 D6] the companies each post covers', () => {
  it('answers per post, not one set for the person', async () => {
    const [east, south, top, finance] = await ask(engineOver(TREE), ['east_sales', 'south', 'group', 'group_finance']);
    expect(east).toEqual(['east']);
    expect(south).toEqual(['south']);
    expect(top).toEqual(['east', 'south', 'suzhou']);
    expect(finance).toEqual([]);
  });

  it('a post without a unit counts once per unit the person belongs to, and a post with one does not ask them', async () => {
    const engine = engineOver(TREE, [member('east_sales'), member('south_sales'), member('group_finance', { user_id: 'li' })]);
    expect(await ask(engine, [null, 'suzhou'])).toEqual([['east', 'south'], ['suzhou']]);
    expect(await ask(engineOver(TREE, [member('group')]), [null])).toEqual([['east', 'south', 'suzhou']]);
    expect(await ask(engineOver(TREE), [null])).toEqual([[]]);

    engine.find.mockClear();
    await ask(engine, ['suzhou']);
    expect(engine.find.mock.calls.map(([object]) => object)).not.toContain('sys_business_unit_member');
  });

  it('in no unit, or in units without a company, a right without a unit covers nothing', async () => {
    const more = [...TREE, unit('club', 'division')];
    for (const members of [[], [member('group_finance')], [member('club')], [member('east', { effective_to: '2020-01-01' })]]) {
      expect(await ask(engineOver(more, members), [null, 'south'])).toEqual([[], ['south']]);
    }
  });

  describe('the records a `company` depth reaches, by their company', () => {
    const reached = async (engine: any, places: Array<string | null>, extra: Partial<PostCompaniesRequest> = {}) => {
      const answer = await resolvePostCompanies(engine, {
        userId: 'zhang', organizationId: 'org_1', posts: places.map((at) => ({ unit: at })), nowMs: NOW, ...extra,
      });
      return { reach: places.map((at) => answer.reach({ unit: at })), at: (at: string) => answer.reach({ unit: at }) };
    };
    const NOTHING = { companies: [], withoutCompany: false };

    it('a group\'s own records are every company\'s, and those without a company the group\'s', async () => {
      const { reach } = await reached(engineOver(TREE), ['east_sales', 'south', 'group', 'group_finance']);
      expect(reach).toEqual([
        { companies: ['east', 'group'], withoutCompany: false },
        { companies: ['group', 'south'], withoutCompany: false },
        { companies: ['east', 'group', 'south', 'suzhou'], withoutCompany: true, countedUnits: ['east', 'group', 'south', 'suzhou'], topOf: ['group'] },
        // A department of the head office has no company above it and none below.
        NOTHING,
      ]);
    });

    it('a group\'s records are its own tree\'s; a tree without a company, a unit switched off and one that is gone reach nothing', async () => {
      const units = [...TREE, unit('club', 'division'), unit('closed', 'department', 'east', { active: false }), unit('other', 'company'), unit('mill', 'company', 'other')];
      const { reach } = await reached(engineOver(units), ['club', 'closed', 'gone', 'mill', 'south']);
      expect(reach).toEqual([
        NOTHING, NOTHING, NOTHING,
        { companies: ['mill', 'other'], withoutCompany: false }, { companies: ['group', 'south'], withoutCompany: false },
      ]);
    });

    it('a right without a unit is answered for the person\'s units together', async () => {
      const units = [...TREE, unit('closed', 'department', 'east', { active: false })];
      const answer = await reached(engineOver(units, [member('east_sales'), member('south_sales'), member('closed')]), [null]);
      expect(answer.reach).toEqual([{ companies: ['east', 'group', 'south'], withoutCompany: false }]);
    });

    it('in no unit: nothing, not even the group\'s records', async () => {
      expect(await reached(engineOver(TREE), [null])).toMatchObject({ reach: [NOTHING] });
    });

    it('without an organization, and for a post nobody asked about, nothing', async () => {
      expect((await reached(engineOver(TREE), ['east', null], { organizationId: null })).reach).toEqual([NOTHING, NOTHING]);
      expect((await reached(engineOver(TREE), ['east'])).at('south')).toEqual(NOTHING);
    });
  });

  describe('fewer than two companies', () => {
    const fewer = async (engine: any, extra: Partial<PostCompaniesRequest> = {}) => (await resolvePostCompanies(engine, {
      userId: 'zhang', organizationId: 'org_1', posts: [{ unit: 'south' }], nowMs: NOW, ...extra,
    })).fewerThanTwoCompanies;
    const without = (...ids: string[]) => TREE.filter((row) => !ids.includes(String(row.id)));

    it('none and one are fewer, whatever stands above; two are not, and a switched-off one counts', async () => {
      expect(await fewer(engineOver([unit('south', 'department')]))).toBe(true);
      expect(await fewer(engineOver(without('east', 'east_sales', 'suzhou')))).toBe(true);
      // The top of a group is no company, also where it is of that kind.
      expect(await fewer(engineOver([unit('head', 'company'), unit('south', 'company', 'head')]))).toBe(true);
      expect(await fewer(engineOver(TREE))).toBe(false);
      expect(await fewer(engineOver(without('suzhou').map((row) => (row.id === 'east' ? { ...row, active: false } : row))))).toBe(false);
    });

    it('is not said of a person who names no organization, and is so where units do not exist', async () => {
      expect(await fewer(engineOver([]), { organizationId: null })).toBe(false);
      expect(await fewer({ ...engineOver(TREE), getSchema: () => undefined })).toBe(true);
      expect(await fewer({ find: vi.fn(async (object: string) => { throw new Error(`no such table: ${object}`); }) })).toBe(true);
    });
  });

  it('a membership counts within its dates', async () => {
    const rows = [
      member('east_sales', { effective_to: '2026-12-27T12:00:00Z' }),
      member('south_sales', { effective_from: '2026-12-27T12:00:00Z' }),
      member('suzhou', { effective_from: '2026-12-28T00:00:00Z' }),
    ];
    expect(await ask(engineOver(TREE, rows), [null])).toEqual([['south']]);
  });

  it('a switched-off unit gives nothing to who is in it, and a switched-off company stays covered from above', async () => {
    const off = (id: string) => TREE.map((row) => (row.id === id ? { ...row, active: false } : row));
    expect(await ask(engineOver(off('east_sales'), [member('east_sales')]), ['east_sales', null, 'east'])).toEqual([[], [], ['east', 'suzhou']]);
    expect(await ask(engineOver(off('south'), [member('south_sales')]), ['group', 'south', 'south_sales', null])).toEqual([
      ['east', 'south', 'suzhou'], [], ['south'], ['south'],
    ]);
  });

  it('stays in the organization named', async () => {
    const abroad = [...TREE, unit('north', 'company', null, { organization_id: 'org_2' }), unit('stray', 'company', null, { organization_id: null })];
    const engine = engineOver(abroad, [member('east', { organization_id: 'org_2' }), member('north'), member('south', { organization_id: null })]);
    expect(await ask(engine, ['north', 'stray', null])).toEqual([[], [], []]);
    for (const [, query] of engine.find.mock.calls) {
      expect(query.where.organization_id).toBe('org_1');
      expect(query.context).toMatchObject({ isSystem: true, tenantId: 'org_1' });
    }
    engine.find.mockClear();
    expect(await ask(engine, ['east', null], { organizationId: undefined })).toEqual([[], []]);
    expect(engine.find).not.toHaveBeenCalled();
  });

  it('a post nobody asked about covers nothing', async () => {
    const answer = await resolvePostCompanies(engineOver(TREE), { userId: 'zhang', organizationId: 'org_1', posts: [{ unit: 'east' }] });
    expect([...answer.of({ unit: 'south' }).companies]).toEqual([]);
  });

  it('a failed read is said, never answered as "covers none"', async () => {
    for (const broken of ['sys_business_unit', 'sys_business_unit_member']) {
      const engine = engineOver(TREE, [member('east')]);
      const find = engine.find.getMockImplementation()!;
      engine.find.mockImplementation(async (object, query) => {
        if (object === broken) throw new Error('connection refused');
        return find(object, query);
      });
      const failure = await ask(engine, ['east', null]).catch((error: unknown) => error);
      expect(isAuthzStoreUnavailableError(failure)).toBe(true);
    }
  });

  it('a kernel without business units covers nothing: not registered, or never created', async () => {
    const unregistered = { ...engineOver(TREE), getSchema: () => undefined };
    expect(await ask(unregistered, ['east', null])).toEqual([[], []]);
    expect(unregistered.find).not.toHaveBeenCalled();
    const uncreated = { find: vi.fn(async (object: string) => { throw new Error(`no such table: ${object}`); }) };
    expect(await ask(uncreated, ['east', null])).toEqual([[], []]);
  });

  it('costs as many rounds as the tree has levels, whatever the number of posts', async () => {
    const engine = engineOver(TREE, [member('east_sales')]);
    await ask(engine, [null, 'south_sales', 'group_finance']);
    // The memberships and the companies, the units asked about, and the top above them.
    expect(engine.find).toHaveBeenCalledTimes(4);
  });
});

describe('[ADR-0117 D6] the companies many posts cover, asked at once', () => {
  it('answers each unit and each person as `resolvePostCompanies` answers one, in as many reads as for one', async () => {
    const members = [member('east_sales'), member('south', { user_id: 'chen' }), member('group', { user_id: 'li' }), member('group_finance', { user_id: 'wang' })];
    const engine = engineOver(TREE, members);
    const people = ['zhang', 'chen', 'li', 'wang', 'nobody'];
    const units = ['group', 'group_finance', 'east_sales', 'gone'];
    const answer = await resolveCompanyCoverages(engine, { organizationId: 'org_1', unitIds: units, userIds: people, nowMs: NOW });
    const said = ({ companies }: { companies: ReadonlySet<string> }) => [...companies].sort();
    expect(people.map((id) => said(answer.ofUser(id)))).toEqual([['east'], ['south'], ['east', 'south', 'suzhou'], [], []]);
    expect(units.map((id) => said(answer.ofUnit(id)))).toEqual([['east', 'south', 'suzhou'], [], ['east'], []]);
    // The memberships, the companies and the units asked about, whose tops the companies' own ways already read.
    const reads = engine.find.mock.calls.length;

    for (const id of people) {
      engine.find.mockClear();
      const one = await resolvePostCompanies(engine, { userId: id, organizationId: 'org_1', posts: [null, ...units].map((unit) => ({ unit })), nowMs: NOW });
      expect(said(one.of({ unit: null }))).toEqual(said(answer.ofUser(id)));
      expect(engine.find).toHaveBeenCalledTimes(reads);
    }
  });
});
