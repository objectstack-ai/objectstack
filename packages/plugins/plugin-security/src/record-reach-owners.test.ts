// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The pre-upgrade list over the rows that count: a membership within its dates,
 * and a unit that is switched on for its own people. What a person reaches goes
 * by both; whose records a unit holds goes by the dates, and the people who own
 * records and have a membership outside its dates are a section of their own
 * (`record-reach-owners.ts`), counted by the store.
 *
 *   East ⊃ East One;  Top ⊃ Shut (switched off) ⊃ Low;  West;  Home
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { bindSecurityCatalogReader, createSecurityCatalogReader } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SysBusinessUnit, SysBusinessUnitMember, SysMember, SysOrganization, SysUser } from '@objectstack/platform-objects/identity';
import { SysAudienceBindingSuggestion } from './objects/sys-audience-binding-suggestion.object.js';
import { SysUserPermissionSet } from './objects/sys-user-permission-set.object.js';
import { SysUserPosition } from './objects/sys-user-position.object.js';
import { buildRecordReachReport, type RecordReach, type RecordReachReport } from './record-reach-report.js';

const SYS = { context: { isSystem: true } } as never;
const NOW = Date.parse('2026-06-01T00:00:00.000Z');
const ORG = 'org_ro';
const [DEAL, QUOTE, LINE, OPEN] = ['ro_deal', 'ro_quote', 'ro_line', 'ro_open'] as const;
const PAST = '2026-01-01T00:00:00.000Z';
const FUTURE = '2026-12-01T00:00:00.000Z';

const crud = { allowRead: true, allowCreate: true, allowEdit: true, allowDelete: true };
const SETS = [
  { name: 'ro_below', objects: { [DEAL]: { ...crud, readScope: 'unit_and_below', writeScope: 'unit' }, [LINE]: { ...crud, readScope: 'unit_and_below' } } },
  { name: 'ro_head', objects: { [DEAL]: { ...crud, readScope: 'own_and_reports' } } },
  { name: 'ro_all', objects: { [DEAL]: { ...crud, readScope: 'org', writeScope: 'org' } } },
].map((set) => PermissionSetSchema.parse(set));
const POSITIONS = [
  { name: 'ro_below', label: 'Lead', permissionSets: ['ro_below'] },
  { name: 'ro_head', label: 'Head', permissionSets: ['ro_head'] },
  { name: 'ro_all', label: 'Boss', permissionSets: ['ro_all'] },
];

let engine: ObjectQL;
let report: RecordReachReport;
const insert = (object: string, rows: unknown) =>
  (engine as unknown as { insert: (o: string, r: unknown, x: never) => Promise<unknown> }).insert(object, rows, SYS);
const run = (extra: { tableAbsent?: (object: string) => boolean } = {}) => buildRecordReachReport({ ql: engine, nowMs: NOW, ...extra });

const object = (name: string, sharingModel: string, extra: Record<string, unknown> = {}) => ({
  name, label: name, sharingModel, tenancy: { enabled: false },
  fields: { id: { name: 'id', type: 'text', primaryKey: true }, name: { name: 'name', type: 'text' }, owner_id: { name: 'owner_id', type: 'text' }, ...extra },
});

beforeAll(async () => {
  engine = new ObjectQL();
  engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }) as never, true);
  await engine.init();
  engine.registerApp({
    id: 'com.example.ro', name: 'Record owners', version: '1.0.0', type: 'plugin', scope: 'system',
    objects: [
      SysUserPosition, SysUserPermissionSet, SysAudienceBindingSuggestion, SysOrganization, SysUser, SysMember, SysBusinessUnit, SysBusinessUnitMember,
      object(DEAL, 'private'), object(QUOTE, 'private'), object(OPEN, 'public_read_write'),
      object(LINE, 'controlled_by_parent', { deal: { name: 'deal', type: 'master_detail', reference: DEAL, required: true } }),
    ],
  } as never);
  await engine.syncSchemas();
  bindSecurityCatalogReader(engine, createSecurityCatalogReader({
    registry: engine.registry as never,
    metadata: {
      get: async (type: string, name: string) => (type === 'permission' ? SETS : type === 'position' ? POSITIONS : []).find((item) => item.name === name) ?? null,
      list: async (type: string) => (type === 'permission' ? SETS : type === 'position' ? POSITIONS : []),
    } as never,
  }));

  await insert('sys_organization', [{ id: ORG, name: 'Example Org', slug: 'default' }]);
  const people = ['mia', 'max', 'may', 'moe', 'top', 'boss', 'eve', 'leo', 'nel', 'off', 'offp', 'gone', 'moved', 'soon', 'idle', 'deep'];
  const manager: Record<string, string> = { gone: 'mid', mid: 'moe' };
  await insert('sys_user', [...people, 'mid'].map((id) => ({
    id, name: `${id[0]!.toUpperCase()}${id.slice(1)}`, email: `${id}@example.test`, manager_id: manager[id] ?? null,
  })));
  await insert('sys_member', people.map((id) => ({ id: `m_${id}`, user_id: id, organization_id: ORG, role: 'member' })));
  const unit = (id: string, name: string, parent: string | null = null, extra: Record<string, unknown> = {}) =>
    ({ id, name, parent_business_unit_id: parent, organization_id: ORG, ...extra });
  await insert('sys_business_unit', [unit('bu_east', 'East'), unit('bu_west', 'West'), unit('bu_home', 'Home'), unit('bu_top', 'Top')]);
  await insert('sys_business_unit', [unit('bu_east_1', 'East One', 'bu_east'), unit('bu_shut', 'Shut', 'bu_top', { active: false })]);
  await insert('sys_business_unit', [unit('bu_low', 'Low', 'bu_shut')]);
  const member = (user_id: string, business_unit_id: string, dates: Record<string, unknown> = {}) =>
    ({ id: `bm_${user_id}_${business_unit_id}`, user_id, business_unit_id, organization_id: ORG, ...dates });
  await insert('sys_business_unit_member', [
    member('eve', 'bu_east', { effective_to: PAST }), member('leo', 'bu_west', { effective_from: FUTURE }), member('leo', 'bu_home'),
    member('nel', 'bu_home', { effective_from: PAST, effective_to: FUTURE }),
    member('off', 'bu_shut'),
    member('gone', 'bu_east_1', { effective_from: '2025-01-01T00:00:00.000Z', effective_to: PAST }),
    member('moved', 'bu_east_1', { effective_to: PAST }), member('moved', 'bu_west', { effective_from: PAST }),
    member('soon', 'bu_east', { effective_from: FUTURE }),
    member('idle', 'bu_east', { effective_to: PAST }),
    member('deep', 'bu_low', { effective_to: PAST }),
  ]);
  const post = (user_id: string, position: string, business_unit_id: string | null) =>
    ({ id: `p_${user_id}_${position}`, user_id, position, business_unit_id, organization_id: ORG });
  await insert('sys_user_position', [
    post('mia', 'ro_below', 'bu_east'), // over East and East One
    post('max', 'ro_below', 'bu_east_1'), // over East One alone
    post('may', 'ro_below', 'bu_west'), // over West, where moved is today
    post('moe', 'ro_below', 'bu_east'), post('moe', 'ro_head', null), // gone is below them on the manager chain
    post('top', 'ro_below', 'bu_top'), // from above, through the unit that is switched off
    post('boss', 'ro_all', 'bu_east'), // the whole organization
    post('eve', 'ro_below', null), post('leo', 'ro_below', null), post('nel', 'ro_below', null), post('off', 'ro_below', null),
    post('offp', 'ro_below', 'bu_shut'),
  ]);
  let n = 0;
  const own = (table: string, owner_id: string, count: number, extra: Record<string, unknown> = {}) =>
    insert(table, Array.from({ length: count }, () => ({ id: `r_${++n}`, name: 'x', owner_id, ...extra })));
  await own(DEAL, 'gone', 3);
  await own(QUOTE, 'gone', 2);
  await own(LINE, 'gone', 4, { deal: 'r_1' });
  await own(DEAL, 'moved', 1);
  await own(OPEN, 'soon', 2);
  await own(DEAL, 'deep', 1);
  await own(DEAL, 'nel', 5);
  report = await run();
}, 60_000);

afterAll(async () => { await (engine as unknown as { destroy?: () => Promise<void> }).destroy?.(); });

const names = (r: RecordReach | null): string[] => (r === null ? [] : r.units.map((u) => u.name));
const changes = (id: string) => (report.people.find((p) => p.userId === id)?.changes ?? []).map((c) => ({
  access: c.access, after: names(c.reachAfter), gained: names(c.gained), lost: names(c.lost), repairs: c.repairs.map((r) => [r.kind, r.unit?.name]),
}));
const owner = (id: string, from: RecordReachReport = report) => from.owners.find((o) => o.userId === id);

describe('what a person reaches, over the rows that count', () => {
  it('a membership that ended gives nothing: names the unit, the date and what to correct', () => {
    const repairs = [['correct_membership_dates', 'East']];
    expect(changes('eve')).toEqual([
      { access: 'read', after: [], gained: [], lost: ['East', 'East One'], repairs },
      { access: 'write', after: [], gained: [], lost: ['East'], repairs },
    ]);
    expect(report.people.find((p) => p.userId === 'eve')!.changes[0]!.repairs[0]!.text)
      .toBe("The membership of 'East' ended on 2026-01-01 00:00 UTC. If the person belongs to the unit today, correct 'Effective To' or clear it.");
  });

  it('a membership that has not begun gives nothing yet, and a current one beside it stands', () => {
    expect(changes('leo').map((c) => [c.after, c.lost, c.repairs])).toEqual(
      [['read'], ['write']].map(() => [['Home'], ['West'], [['correct_membership_dates', 'West']]]));
    expect(changes('nel')).toEqual([]);
  });

  it('a unit that is switched off gives its own people nothing, by a membership and by a post', () => {
    for (const id of ['off', 'offp']) {
      expect(changes(id).map((c) => [c.after, c.lost, c.repairs])).toEqual([
        [[], ['Low', 'Shut'], [['switch_unit_on', 'Shut']]], [[], ['Shut'], [['switch_unit_on', 'Shut']]],
      ]);
    }
  });

  it('from above, a unit that is switched off and the ones below it stay reached', () => {
    expect(changes('top')).toEqual([]);
  });
});

describe('the reads behind the list', () => {
  it('the members of the organization, which every resolution lists, are read once; a person\'s own rows each time', async () => {
    const find = vi.spyOn(engine as any, 'find');
    try {
      expect(await run()).toEqual(report);
      const members = find.mock.calls.filter(([name]) => name === 'sys_member').map(([, query]) => (query as { where: Record<string, unknown> }).where);
      expect(members.filter((where) => where.organization_id === ORG)).toHaveLength(1);
      expect(members.filter((where) => where.user_id !== undefined).length).toBeGreaterThan(5);
    } finally {
      find.mockRestore();
    }
  });
});

describe('a date the store holds as empty text is open', () => {
  // What a release before 17.5 stored in SQLite for a date somebody cleared.
  const listWith = async (table: string, id: string, columns: Record<string, ''>): Promise<RecordReachReport> => {
    const rows = () => (engine as any).getDriverByName('com.objectstack.driver.sql').knex(table).where({ id });
    const [stored] = await rows().select(Object.keys(columns));
    await rows().update(columns);
    try {
      expect(await rows().select(Object.keys(columns))).toEqual([columns]);
      return await run();
    } finally {
      await rows().update(stored);
    }
  };

  it.each([[{ effective_from: '' }], [{ effective_to: '' }], [{ effective_from: '', effective_to: '' }]] as const)('a membership with %j is current, and nobody is listed for it', async (columns) => {
    expect(await listWith('sys_business_unit_member', 'bm_nel_bu_home', columns as Record<string, ''>)).toEqual(report);
  });

  it('a membership that ended, with an empty start, is listed with no start', async () => {
    expect(owner('moved', await listWith('sys_business_unit_member', 'bm_moved_bu_east_1', { effective_from: '' })))
      .toMatchObject({ membership: 'ended', effectiveFrom: null, effectiveTo: PAST });
  });

  it('a post counts', async () => {
    expect(await listWith('sys_user_position', 'p_max_ro_below', { valid_from: '', valid_until: '' })).toEqual(report);
  });
});

describe('the people who own records and have a membership outside its dates', () => {
  it('names the unit, the dates, the number of records on each object, and who no longer reaches them', () => {
    expect(owner('gone')).toEqual({
      userId: 'gone', name: 'Gone', email: 'gone@example.test', organizationId: ORG, organization: 'Example Org',
      unit: { id: 'bu_east_1', name: 'East One' }, membership: 'ended', effectiveFrom: '2025-01-01T00:00:00.000Z', effectiveTo: PAST, inUnits: [],
      // The lines follow their deal, so they are not counted apart.
      records: 5, recordsByObject: [{ object: DEAL, records: 3 }, { object: QUOTE, records: 2 }],
      noLongerReachedBy: [
        // Eve's own membership of East, above it, has ended too.
        { userId: 'eve', name: 'Eve', email: 'eve@example.test', read: [DEAL], write: [] },
        { userId: 'max', name: 'Max', email: 'max@example.test', read: [DEAL], write: [DEAL] },
        { userId: 'mia', name: 'Mia', email: 'mia@example.test', read: [DEAL], write: [] },
      ],
      repairs: [
        expect.objectContaining({ kind: 'hand_over_records' }), expect.objectContaining({ kind: 'correct_membership_dates' }), expect.objectContaining({ kind: 'move_person' }),
      ],
    });
  });

  it('does not name who reaches them another way: the whole organization, or the manager chain', () => {
    const named = report.owners.flatMap((o) => o.noLongerReachedBy.map((p) => p.userId));
    expect(named).not.toContain('boss');
    expect(owner('gone')!.noLongerReachedBy.map((p) => p.userId)).not.toContain('moe');
  });

  it('a person who is in another unit today: names it, and only the people the records leave', () => {
    expect(owner('moved')).toMatchObject({ inUnits: [{ id: 'bu_west', name: 'West' }], repairs: [{ kind: 'hand_over_records' }, { kind: 'correct_membership_dates' }] });
    expect(owner('moved')!.noLongerReachedBy.map((p) => p.userId)).toEqual(['eve', 'max', 'mia', 'moe']);
  });

  it('a membership that has not begun, with records nobody loses, and one below a unit that is switched off', () => {
    expect(owner('soon')).toMatchObject({ membership: 'not_begun', effectiveFrom: FUTURE, records: 2, recordsByObject: [{ object: OPEN, records: 2 }], noLongerReachedBy: [] });
    expect(owner('deep')!.noLongerReachedBy.map((p) => p.userId)).toEqual(['off', 'offp', 'top']);
  });

  it('lists nobody who owns nothing or whose membership counts, and says how many memberships it read', () => {
    expect(report.owners.map((o) => o.userId)).toEqual(['deep', 'gone', 'moved', 'soon']);
    // eve, leo, gone, moved, soon, idle, deep
    expect(report.membershipsOutsideDates).toBe(7);
    expect(report.uncountedObjects).toEqual([]);
  });

  it('counts by the store: no record is read, an absent table is not asked, and an object it cannot count is named', async () => {
    const find = vi.spyOn(engine as any, 'find');
    const real = (engine as any).aggregate.bind(engine);
    const aggregate = vi.spyOn(engine as any, 'aggregate').mockImplementation(async (...args: unknown[]) => {
      if (args[0] === QUOTE) throw new Error('no such column: owner_id');
      return real(...args);
    });
    try {
      const again = await run({ tableAbsent: (name) => name === OPEN });
      expect(again.uncountedObjects).toEqual([QUOTE]);
      expect(owner('gone', again)).toMatchObject({ records: 3 });
      expect(owner('soon', again)).toBeUndefined();
      expect(aggregate.mock.calls.map(([name]) => name)).toEqual([DEAL, QUOTE]);
      expect(find.mock.calls.filter(([name]) => String(name).startsWith('ro_'))).toEqual([]);
    } finally {
      find.mockRestore();
      aggregate.mockRestore();
    }
  });
});
