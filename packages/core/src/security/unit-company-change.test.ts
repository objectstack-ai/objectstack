// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
// [#44086, ADR-0117] What a change of a unit's kind or parent does to the
// company of people and of records, read before anything is saved.

import { describe, expect, it } from 'vitest';
import { OWNER_FIELD_DEF, OWNING_COMPANY_FIELD_DEF } from '@objectstack/spec/data';
import { previewUnitCompanyChange, type UnitCompanyChange, type UnitCompanyEngine } from './unit-company-change.js';

type Row = Record<string, any>;

const marked = { owner_id: OWNER_FIELD_DEF, owning_company_id: OWNING_COMPANY_FIELD_DEF, organization_id: { type: 'text' } };
const SCHEMAS: Record<string, any> = Object.fromEntries([
  { name: 'account', label: 'Account', fields: marked },
  { name: 'quote', label: 'Quote', fields: marked },
  { name: 'quote_line', label: 'Quote line', fields: { quote: { type: 'master_detail', reference: 'quote' }, ...marked } },
  // Nobody can move these: no data API for an update, and no column.
  { name: 'sealed_note', enable: { apiEnabled: false }, fields: marked },
  { name: 'currency', ownership: 'org', fields: {} },
].map((o) => [o.name, o]));

const CALLER = { userId: 'u_admin', tenantId: 'org_1' };

function fakeEngine(tables: Record<string, Row[]>, refuseRead: string[] = []) {
  const matches = (r: Row, where: Row | undefined) => Object.entries(where ?? {}).every(([k, v]) => {
    if (v !== null && typeof v === 'object') {
      const [[op, operand], ...more] = Object.entries(v as Row);
      if (more.length > 0 || (op !== '$in' && op !== '$gt')) throw new Error('mock find: only $in and $gt are implemented');
      return op === '$gt' ? String(r[k]) > operand : operand.includes(r[k]);
    }
    return (r[k] ?? null) === v;
  });
  const read = (object: string, q: any): Row[] => {
    expect(q?.context, 'every read runs as the caller').toBe(CALLER);
    if (refuseRead.includes(object)) throw Object.assign(new Error('no'), { code: 'PERMISSION_DENIED', status: 403 });
    return (tables[object] ?? []).filter((r) => matches(r, q?.where)).sort((a, b) => (a.id < b.id ? -1 : 1));
  };
  const engine: UnitCompanyEngine = {
    getConfigs: () => SCHEMAS,
    async count(object, q) { return read(object, q).length; },
    async find(object, q) { return read(object, q).slice(0, q?.limit ?? Infinity).map((r) => ({ ...r })); },
  };
  return engine;
}

const unit = (id: string, kind: string, parent: string | null = null, organization = 'org_1'): Row =>
  ({ id, name: id.toUpperCase(), kind, parent_business_unit_id: parent, organization_id: organization });
const person = (id: string, unitId: string | null): Row => ({ id, primary_business_unit_id: unitId });
const row = (id: string, company: string | null, owner: string, extra: Row = {}): Row =>
  ({ id, owning_company_id: company, owner_id: owner, organization_id: 'org_1', ...extra });

/** A group of two companies; Suzhou is a department of East with a team under it. */
const scene = (): Record<string, Row[]> => ({
  sys_business_unit: [
    unit('group', 'company'), unit('east', 'company', 'group'), unit('south', 'company', 'group'),
    unit('suzhou', 'department', 'east'), unit('suzhou_a', 'team', 'suzhou'), unit('office', 'department', 'group'),
    unit('elsewhere', 'company', null, 'org_2'),
  ],
  sys_user: [
    person('u_east', 'east'), person('u_sz', 'suzhou'), person('u_sz_a', 'suzhou_a'), person('u_south', 'south'),
    person('u_office', 'office'), person('u_none', null),
  ],
  account: [row('a1', 'east', 'u_sz'), row('a2', 'east', 'u_east'), row('a3', 'south', 'u_sz'), row('a4', null, 'u_sz'), row('a5', 'south', 'u_south'), row('a6', null, 'u_office')],
  quote: [row('q1', 'east', 'u_sz_a'), row('q2', 'east', 'u_sz')],
  quote_line: [row('l1', 'east', 'u_sz', { quote: 'q1' })],
  sealed_note: [row('s1', 'east', 'u_sz')],
});
const preview = (changes: UnitCompanyChange[], tables = scene(), refuseRead?: string[]) =>
  previewUnitCompanyChange(fakeEngine(tables, refuseRead), changes, CALLER);

describe('[#44086] previewUnitCompanyChange', () => {
  it('a department that becomes a company takes its people, and offers what they own in the old company', async () => {
    const answer = await preview([{ unitId: 'suzhou', kind: 'company' }]);
    expect(answer.groups).toEqual([{
      reason: 'people',
      from: { id: 'east', name: 'EAST' },
      to: { id: 'suzhou', name: 'SUZHOU' },
      people: 2,
      unitIds: ['suzhou', 'suzhou_a'],
      // The line goes along with its quote and is not counted on its own.
      objects: [
        { object: 'account', label: 'Account', count: 1, along: [] },
        { object: 'quote', label: 'Quote', count: 2, along: [{ object: 'quote_line', label: 'Quote line' }] },
      ],
    }]);
    expect(answer.companies.map((company) => company.id)).toEqual(['east', 'south', 'suzhou']);
  });

  it('a company that becomes a department leaves its mark behind: every record of it, whoever owns it', async () => {
    const answer = await preview([{ unitId: 'south', kind: 'department' }]);
    expect(answer.groups).toEqual([{
      reason: 'unit', from: { id: 'south', name: 'SOUTH' }, to: null, people: 1,
      objects: [{ object: 'account', label: 'Account', count: 2, along: [] }],
    }]);
    // Below another company, that one is where its people and records go.
    const tables = scene();
    tables.sys_business_unit!.find((u) => u.id === 'south')!.parent_business_unit_id = 'east';
    expect((await preview([{ unitId: 'south', kind: 'department' }], tables)).groups[0]!.to).toEqual({ id: 'east', name: 'EAST' });
  });

  it('counts a detail on its own where every record of the unit is meant', async () => {
    const answer = await preview([{ unitId: 'east', kind: 'division' }]);
    expect(answer.groups.map((group) => group.reason)).toEqual(['unit']);
    expect(answer.groups[0]!.objects.map((entry) => [entry.object, entry.count])).toEqual([['account', 2], ['quote', 2], ['quote_line', 1]]);
  });

  it('a first company below one of two top units: that one stands for its group, and its people have none', async () => {
    const tables = {
      ...scene(),
      sys_business_unit: [unit('group', 'company'), unit('office', 'department', 'group'), unit('other', 'company')],
      sys_user: [person('u_top', 'group'), person('u_office', 'office')],
      account: [row('a1', 'group', 'u_office'), row('a2', 'group', 'u_none')],
      quote: [], quote_line: [],
    };
    const answer = await preview([{ unitId: 'office', kind: 'company' }], tables);
    const group = { id: 'group', name: 'GROUP' };
    const office = { id: 'office', name: 'OFFICE' };
    expect(answer.groups).toEqual([
      { reason: 'unit', from: group, to: null, people: 1, objects: [{ object: 'account', label: 'Account', count: 2, along: [] }] },
      // Their records are among the ones above, so none is counted twice.
      { reason: 'people', from: group, to: office, people: 1, unitIds: ['office'], objects: [] },
    ]);
    expect(answer.companies).toEqual([office, { id: 'other', name: 'OTHER' }]);
  });

  it('another parent changes the company of the people below, also from none and to none', async () => {
    const moved = await preview([{ unitId: 'suzhou', parentId: 'south' }]);
    expect(moved.groups).toMatchObject([{ reason: 'people', from: { id: 'east' }, to: { id: 'south' }, people: 2 }]);
    const joined = await preview([{ unitId: 'office', parentId: 'east' }]);
    expect(joined.groups).toMatchObject([{
      reason: 'people', from: null, to: { id: 'east' }, people: 1, objects: [{ object: 'account', count: 1 }],
    }]);
    const left = await preview([{ unitId: 'suzhou', parentId: 'group' }]);
    // Their records stay in East, which is still a company: there is nothing to offer.
    expect(left.groups).toMatchObject([{ reason: 'people', from: { id: 'east' }, to: null, people: 2, objects: [] }]);
  });

  it('counts what more than a thousand people own', async () => {
    const people = Array.from({ length: 1500 }, (_, index) => person(`p${String(index).padStart(4, '0')}`, 'suzhou'));
    const tables = { ...scene(), sys_user: people, account: people.map(({ id }) => row(`a_${id}`, 'east', id)) };
    const [group] = (await preview([{ unitId: 'suzhou', kind: 'company' }], tables)).groups;
    expect(group).toMatchObject({ people: 1500, unitIds: ['suzhou', 'suzhou_a'], objects: [{ object: 'account', count: 1500 }] });
  });

  it('judges several changes as one', async () => {
    // Suzhou becomes a company and moves out of East in one save.
    const answer = await preview([{ unitId: 'suzhou', kind: 'company' }, { unitId: 'suzhou_a', parentId: 'south' }]);
    expect(answer.groups.map((group) => [group.from?.id, (group.to as Row)?.id, group.people])).toEqual([
      ['east', 'suzhou', 1], ['east', 'south', 1],
    ]);
  });

  it('answers nothing where nobody and no record changes company', async () => {
    expect((await preview([{ unitId: 'suzhou', kind: 'division' }])).groups).toEqual([]);
  });

  it('answers nothing while the organization goes from one company to several', async () => {
    const tables = { ...scene(), sys_business_unit: [unit('group', 'company'), unit('office', 'department', 'group'), unit('elsewhere', 'company', null, 'org_2')] };
    expect(await preview([{ unitId: 'office', kind: 'company' }], tables)).toEqual({ companies: [], groups: [] });
  });

  it('answers nothing in an organization that has fewer than two companies before and after', async () => {
    const tables = { ...scene(), sys_business_unit: [unit('top', 'division'), unit('suzhou', 'department', 'top'), unit('elsewhere', 'company', null, 'org_2')] };
    expect(await preview([{ unitId: 'suzhou', kind: 'company' }], tables)).toEqual({ companies: [], groups: [] });
  });

  it('leaves out an object the caller may not read, and refuses a unit they cannot see', async () => {
    const answer = await preview([{ unitId: 'suzhou', kind: 'company' }], scene(), ['quote']);
    expect(answer.groups[0]!.objects.map((entry) => entry.object)).toEqual(['account']);
    await expect(preview([{ unitId: 'elsewhere', kind: 'department' }])).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    await expect(preview([])).rejects.toMatchObject({ status: 400 });
  });
});
