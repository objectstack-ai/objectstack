// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import type { CompanyReach } from '@objectstack/spec/contracts';
import { resolveMemberCompanies } from './member-companies.js';
import { namingDepthOf, resolveNameableCompanies, writeScopeObjectOf, type NamingDepth } from './nameable-companies.js';
import { resolvePostCompanies } from './post-companies.js';

type Row = Record<string, any>;

const unit = (id: string, kind: string, parent: string | null = null): Row =>
  ({ id, kind, parent_business_unit_id: parent, organization_id: 'org_1', active: true });
const TREE = [
  unit('group', 'company'),
  unit('finance', 'department', 'group'),
  unit('east', 'company', 'group'),
  unit('east_sales', 'department', 'east'),
  unit('south', 'company', 'group'),
  unit('south_sales', 'department', 'south'),
  unit('other_group', 'division'),
  unit('mill', 'company', 'other_group'),
  unit('works', 'company', 'other_group'),
];
const IDS = ['group', 'east', 'south', 'other_group', 'mill', 'works', 'finance', 'nowhere'];
const OWN: NamingDepth = { scope: 'own' };

/** The engine over fixed rows: equality and `$in` in the condition, and nothing else. `at`: the units the person is a member of. */
function engineOver(units: Row[], at: string[] = []) {
  const tables: Record<string, Row[]> = {
    sys_business_unit: units,
    sys_business_unit_member: at.map((business_unit_id) => ({ user_id: 'zhang', business_unit_id, organization_id: 'org_1' })),
  };
  const holds = (row: Row, where: Row) => Object.entries(where).every(([key, want]) => {
    if (want === null || typeof want !== 'object') return (row[key] ?? null) === want;
    if (Object.keys(want).join() !== '$in') throw new Error(`unsupported operator in ${JSON.stringify(where)}`);
    return want.$in.includes(row[key]);
  });
  return {
    find: vi.fn(async (object: string, query: any): Promise<Row[]> => tables[object]!.filter((row) => holds(row, query.where))
      .map((row) => Object.fromEntries(['id', ...query.fields].map((field) => [field, row[field] ?? null])))),
  };
}

const ask = (engine: any, depth: NamingDepth = OWN, organizationId: string | null = 'org_1') =>
  resolveNameableCompanies(engine, { userId: 'zhang', organizationId, depth });
const named = async (engine: any, depth?: NamingDepth) => {
  const nameable = await ask(engine, depth);
  return IDS.filter((id) => nameable.names(id));
};
const left = async (engine: any, depth?: NamingDepth) => {
  const nameable = await ask(engine, depth);
  const out: Array<string | null> = [];
  for (const mark of [null, ...IDS]) if (await nameable.mayLeave(mark)) out.push(mark);
  return out;
};
/** A `company` depth held at one unit. */
const companyDepthAt = async (engine: any, at: string): Promise<NamingDepth> => {
  const posts = await resolvePostCompanies(engine, { userId: 'zhang', organizationId: 'org_1', posts: [{ unit: at }] });
  return { scope: 'own', companies: posts.reach({ unit: at }) as CompanyReach };
};
/** What is in no company: left by whoever may change the record. */
const IN_NONE = [null, 'finance', 'nowhere'];

describe('[ADR-0117 D6] a person\'s own companies', () => {
  const own = async (...at: string[]) => [...(await resolveMemberCompanies(engineOver(TREE, at), { userId: 'zhang', organizationId: 'org_1' })).companies].sort();

  it('are those of the units they are a member of, and of the top of a group every one below it', async () => {
    expect(await own('east_sales')).toEqual(['east']);
    expect(await own('east_sales', 'mill')).toEqual(['east', 'mill']);
    expect(await own('group')).toEqual(['east', 'south']);
    expect(await own('finance')).toEqual([]);
    expect(await own()).toEqual([]);
  });

  it('are none without an organization, and say when there is nothing to tell apart', async () => {
    expect((await resolveMemberCompanies(engineOver(TREE, ['east']), { userId: 'zhang', organizationId: null })).companies.size).toBe(0);
    const answer = async (units: Row[]) => (await resolveMemberCompanies(engineOver(units, ['east']), { userId: 'zhang', organizationId: 'org_1' })).fewerThanTwoCompanies;
    expect([await answer([unit('east', 'company')]), await answer(TREE)]).toEqual([true, false]);
  });
});

describe('[ADR-0117 D2, D4] the companies a person may name', () => {
  it('are their own, whatever the depth: none for a person of no company', async () => {
    // The group is a unit of the person's own tree. That it is no record's company is the engine's to say.
    expect(await named(engineOver(TREE, ['east_sales']))).toEqual(['group', 'east']);
    expect(await named(engineOver(TREE, ['finance']))).toEqual([]);
    expect(await named(engineOver(TREE, ['group']))).toEqual(['group', 'east', 'south']);
  });

  it('and those of a `company` write depth, beside the own ones', async () => {
    const engine = engineOver(TREE, ['east_sales']);
    expect(await named(engine, await companyDepthAt(engine, 'south_sales'))).toEqual(['group', 'east', 'south']);
  });

  it.each<[string, NamingDepth]>([['org', { scope: 'org' }], ['Modify All', { scope: 'own', companies: 'every' }]])(
    'under %s every one, without a read', async (_name, depth) => {
      const engine = engineOver(TREE);
      const nameable = await ask(engine, depth);
      expect([nameable.every, await nameable.mayLeave('group')]).toEqual([true, true]);
      expect(engine.find).not.toHaveBeenCalled();
    });

  it('with fewer than two companies nothing is limited, after one read of the units', async () => {
    for (const units of [[], [unit('group', 'division')], [unit('group', 'division'), unit('east', 'company', 'group')], [unit('group', 'company'), unit('east', 'company', 'group')]]) {
      const engine = engineOver(units);
      expect((await ask(engine)).every).toBe(true);
      expect(engine.find.mock.calls.map(([object]) => object)).toEqual(['sys_business_unit']);
    }
    // Also with a department between the group and its one company.
    expect((await ask(engineOver([unit('group', 'company'), unit('asia', 'division', 'group'), unit('east', 'company', 'asia')]))).every).toBe(true);
  });

  it('is unlimited where units do not exist, and throws where they cannot be read', async () => {
    const find = vi.fn();
    expect((await ask({ find, getSchema: () => undefined })).every).toBe(true);
    expect(find).not.toHaveBeenCalled();
    await expect(ask({ find: async () => { throw new Error('the store is away'); } })).rejects.toThrow(/could not|away|unavailable/i);
  });
});

describe('[ADR-0117 D4] the company a record leaves on a move', () => {
  it('has to be reached; a record in no company leaves none', async () => {
    expect(await left(engineOver(TREE, ['east_sales']))).toEqual([null, 'east', 'finance', 'nowhere']);
    expect(await left(engineOver(TREE, []))).toEqual(IN_NONE);
  });

  it('of a record marked with the group: for who stands at the top of that group, and for nobody below it', async () => {
    expect(await left(engineOver(TREE, ['group']))).toEqual([null, 'group', 'east', 'south', 'finance', 'nowhere']);
    expect(await left(engineOver(TREE, ['other_group']))).toEqual([null, 'other_group', 'mill', 'works', 'finance', 'nowhere']);
    // Every company of the group, and still not its top.
    expect(await left(engineOver(TREE, ['east', 'south']))).toEqual([null, 'east', 'south', 'finance', 'nowhere']);
    const engine = engineOver(TREE);
    expect(await left(engine, await companyDepthAt(engine, 'group'))).toEqual([null, 'group', 'east', 'south', 'finance', 'nowhere']);
  });

  it('with two groups: the top of one does not open the other, also where the person has every company of it', async () => {
    const TWO = [...TREE.filter(({ id }) => id !== 'works'), unit('works', 'department', 'mill')];
    const TWO_COMPANIES = TWO.map((row) => (row.id === 'other_group' ? { ...row, kind: 'company' } : row));
    for (const units of [TWO, TWO_COMPANIES]) {
      expect(await left(engineOver(units, ['group', 'works']))).toEqual([null, 'group', 'east', 'south', 'mill', 'works', 'finance', 'nowhere']);
      const engine = engineOver(units, ['works']);
      expect(await left(engine, await companyDepthAt(engine, 'group'))).toEqual([null, 'group', 'east', 'south', 'mill', 'works', 'finance', 'nowhere']);
    }
  });
});

describe('[#46272] the object whose write scope counts', () => {
  const detail = (name: string, master: string, sharingModel = 'controlled_by_parent') =>
    ({ name, sharingModel, fields: { parent: { type: 'master_detail', reference: master, required: true } } });
  const objects: Record<string, unknown> = {
    order: { name: 'order', sharingModel: 'private', fields: {} },
    line: detail('line', 'order'), batch: detail('batch', 'line'), note: detail('note', 'order', 'private'), stray: detail('stray', 'gone'),
  };
  const of = (name: string) => writeScopeObjectOf({ getSchema: (object: string) => objects[object] } as any, name);

  it('is the master at the top for a detail that follows it, and the object itself for every other', () => {
    expect(['order', 'line', 'batch', 'note', 'stray', 'unknown'].map(of)).toEqual(['order', 'order', 'order', 'note', 'stray', 'unknown']);
    expect(writeScopeObjectOf({}, 'line')).toBe('line');
  });

  it('gives the depth, `own` where none is stated there, and Modify All on the detail itself', async () => {
    const depth = (name: string, stated: Record<string, NamingDepth>, modifies: string[] = []) => namingDepthOf(
      { getSchema: (object: string) => objects[object] } as any, name,
      { modifiesAll: async (object) => modifies.includes(object), depthOn: async (object) => stated[object] },
    );
    expect(await depth('batch', { order: { scope: 'unit' }, line: { scope: 'org' }, batch: { scope: 'org' } })).toEqual({ scope: 'unit' });
    expect(await depth('batch', { line: { scope: 'org' } })).toEqual(OWN);
    expect(await depth('batch', { order: OWN }, ['batch'])).toEqual({ scope: 'org' });
    expect(await depth('batch', { order: OWN }, ['line'])).toEqual(OWN);
    expect(await depth('order', { order: { scope: 'org' } })).toEqual({ scope: 'org' });
  });
});
