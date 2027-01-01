// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47749] How long an approval takes, by the department of the people on the
// record: a dataset's duration measure answers where the dataset joins
// `sys_user`, with and without a member that uses the join, for a reader of
// every record and for one who reads only their own.
//
// Two middlewares of the platform were registered for `sys_user` by name. Both
// watch writes, and an object-keyed registration says "a gate on this object",
// so the native-SQL path gave up every dataset that joins a person, and a
// duration is computed on no other path.
//
// Expected numbers are computed from the records the DATA door hands the same
// reader, so an answer that counts a record they may not read is red.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defineStack } from '@objectstack/spec';
import { ObjectSchema, Field } from '@objectstack/spec/data';
import { PermissionSetSchema } from '@objectstack/spec/security';
import { SecurityPlugin, securityDefaultPermissionSets } from '@objectstack/plugin-security';
import { bootStack, type VerifyStack } from '@objectstack/verify';
import { ownPostgresDatabase } from './live-database.testkit.js';

type Row = Record<string, any>;

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const CELLS = [
  { name: 'sqlite', runs: true, live: false },
  { name: 'postgresql (OS_TEST_POSTGRES_URL)', runs: !!PG_URL, live: true },
];
const CLAIM = 'dur_claim';
const SYS = { context: { isSystem: true } } as const;
const DAY = 86_400_000;
const RESTRICTED = '(restricted)';

const read = { allowRead: true };
const readEvery = { allowRead: true, viewAllRecords: true };
/** Reads the claims they own and the people of their organization. */
const OWN = PermissionSetSchema.parse({ name: 'dur_own', label: 'Own', objects: { [CLAIM]: read, sys_user: read, sys_business_unit: read } });
const EVERY = PermissionSetSchema.parse({ name: 'dur_every', label: 'Every', objects: { [CLAIM]: readEvery, sys_user: readEvery, sys_business_unit: readEvery } });

const app = () => defineStack({
  manifest: { id: 'com.dogfood.duration-by-person', namespace: 'dur', version: '0.0.0', type: 'app', name: 'Duration by person fixture' },
  objects: [ObjectSchema.create({
    name: CLAIM, label: 'Claim', pluralLabel: 'Claims', sharingModel: 'private',
    fields: {
      name: Field.text({ label: 'Name', required: true }),
      owner_id: Field.lookup('sys_user', { label: 'Owner' }),
      approver: Field.lookup('sys_user', { label: 'Approver' }),
      submitted_date: Field.datetime({ label: 'Submitted' }),
      approved_date: Field.datetime({ label: 'Approved' }),
    },
  })],
} as never);

const duration = { from: 'submitted_date', to: 'approved_date', unit: 'days' };
const DATASET = {
  name: 'dur_claims', label: 'Claims', object: CLAIM,
  include: ['owner_id', 'approver'],
  dimensions: [
    { name: 'department', label: 'Department', field: 'owner_id.primary_business_unit_id', type: 'lookup' },
    { name: 'approver_department', label: 'Approver department', field: 'approver.primary_business_unit_id', type: 'lookup' },
    { name: 'title', label: 'Title', field: 'name', type: 'string' },
  ],
  measures: [
    { name: 'claims', label: 'Claims', aggregate: 'count' },
    ...(['avg', 'sum', 'min', 'max'] as const).map((aggregate) => ({ name: `${aggregate}_days`, label: aggregate, aggregate, duration })),
    { name: 'east_avg_days', label: 'East', aggregate: 'avg', duration, filter: { 'owner_id.name': 'East Person' } },
  ],
};
const DURATIONS = ['avg_days', 'sum_days', 'min_days', 'max_days'];

const statsOf = (claims: readonly Row[]) => {
  const days = claims.flatMap((c) => (c.submitted_date && c.approved_date ? [(Date.parse(c.approved_date) - Date.parse(c.submitted_date)) / DAY] : []));
  const sum = days.reduce((a, d) => a + d, 0);
  return { avg_days: days.length ? sum / days.length : null, sum_days: sum, min_days: days.length ? Math.min(...days) : null, max_days: days.length ? Math.max(...days) : null };
};

for (const cell of CELLS) {
  describe.skipIf(!cell.runs)(`[#47749] a duration measure in a dataset that joins a person (${cell.name})`, () => {
    let stack: VerifyStack;
    let database: Awaited<ReturnType<typeof ownPostgresDatabase>> | undefined;
    let ql: any;
    const token = {} as Record<'every' | 'own', string>;
    const unit = {} as Record<'east' | 'west', string>;
    /** The department of each person, as the system reads it. */
    const departmentOf = new Map<string, string | null>();
    let ownId: string;

    beforeAll(async () => {
      if (cell.live) database = await ownPostgresDatabase(PG_URL!, import.meta.url);
      stack = await bootStack(app(), {
        ...(database ? { databaseDriver: 'postgres' as const, databaseUrl: database.url } : {}),
        security: new SecurityPlugin({ defaultPermissionSets: [...securityDefaultPermissionSets, OWN, EVERY], fallbackPermissionSet: OWN.name }),
      });
      ql = await stack.kernel.getServiceAsync<any>('objectql');
      await stack.signIn();
      token.every = await stack.signUp('dur-every@verify.test');
      token.own = await stack.signUp('dur-own@verify.test');
      const uid = async (email: string) => (await ql.findOne('sys_user', { where: { email }, ...SYS })).id as string;
      const everyId = await uid('dur-every@verify.test');
      ownId = await uid('dur-own@verify.test');
      await ql.insert('sys_user_permission_set', { user_id: everyId, permission_set: EVERY.name }, SYS);
      for (const name of ['east', 'west'] as const) unit[name] = (await ql.insert('sys_business_unit', { name, kind: 'department' }, SYS)).id;
      // A person of no organization: the one reader may not read them.
      const stranger = (await ql.insert('sys_user', { name: 'West Person', email: 'dur-west@verify.test' }, SYS)).id as string;
      await ql.update('sys_user', { id: ownId, name: 'East Person', primary_business_unit_id: unit.east }, SYS);
      await ql.update('sys_user', { id: stranger, primary_business_unit_id: unit.west }, SYS);
      for (const [id, dept] of [[ownId, unit.east], [stranger, unit.west], [everyId, null]] as const) departmentOf.set(id, dept);

      const claim = (name: string, owner_id: string, approver: string | null, submitted: string | null, approved: string | null) => ql.insert(CLAIM, {
        name, owner_id, approver, submitted_date: submitted && `2026-03-${submitted}T08:00:00.000Z`, approved_date: approved && `2026-03-${approved}T08:00:00.000Z`,
      }, SYS);
      await claim('e1', ownId, stranger, '01', '03');
      await claim('e2', ownId, ownId, '01', '07');
      await claim('e3', ownId, null, '02', null);
      await claim('w1', stranger, ownId, '01', '02');
      await claim('w2', stranger, stranger, '01', '11');
      await claim('n1', everyId, stranger, '05', '09');
    }, 180_000);

    afterAll(async () => {
      await stack?.stop();
      await database?.drop();
    });

    const query = async (who: 'every' | 'own', selection: Row, dataset: Row = DATASET): Promise<Row> => {
      const res = await stack.apiAs(token[who], 'POST', '/analytics/dataset/query', { dataset, selection });
      const text = await res.text();
      expect(res.status, text).toBe(200);
      return JSON.parse(text) as Row;
    };
    const claimsOf = async (who: 'every' | 'own'): Promise<Row[]> =>
      ((await (await stack.apiAs(token[who], 'GET', `/data/${CLAIM}?limit=100`)).json()) as { records: Row[] }).records;
    const expectStats = (row: Row | undefined, claims: readonly Row[], label: string) => {
      const expected = statsOf(claims);
      for (const name of DURATIONS as (keyof typeof expected)[]) {
        if (expected[name] === null) expect(row?.[name], `${label} ${name}`).toBeNull();
        else expect(row?.[name], `${label} ${name}`).toBeCloseTo(expected[name]!, 9);
      }
    };

    it('premise: no middleware is registered for sys_user by name, and the two readers see different claims and people', async () => {
      expect(ql.hasObjectMiddleware('sys_user')).toBe(false);
      expect(ql.hasObjectMiddleware('sys_session')).toBe(false);
      expect((await claimsOf('every')).map((c) => c.name).sort()).toEqual(['e1', 'e2', 'e3', 'n1', 'w1', 'w2']);
      expect((await claimsOf('own')).map((c) => c.name).sort()).toEqual(['e1', 'e2', 'e3']);
      const people = (await (await stack.apiAs(token.own, 'GET', '/data/sys_user')).json()) as { records: Row[] };
      expect(people.records.map((p) => p.id)).toContain(ownId);
      expect(people.records.map((p) => p.name)).not.toContain('West Person');
    });

    describe.each(['every', 'own'] as const)('read as: %s', (who) => {
      it('the query that does not use the person answers, as the dataset without the include does', async () => {
        const answer = await query(who, { measures: DURATIONS });
        expectStats(answer.rows[0], await claimsOf(who), 'all');
        const plain = { ...DATASET, include: undefined, dimensions: [], measures: DATASET.measures.filter((m) => m.name !== 'east_avg_days') };
        expect(answer.rows).toEqual((await query(who, { measures: DURATIONS }, plain)).rows);
      });

      it('grouped by the owner\'s department, each group is the mean of its own claims', async () => {
        const { rows } = await query(who, { dimensions: ['department'], measures: ['claims', ...DURATIONS] });
        const claims = await claimsOf(who);
        const groups = Map.groupBy(claims, (c) => departmentOf.get(c.owner_id) ?? null);
        expect(rows).toHaveLength(groups.size);
        for (const [dept, members] of groups) {
          const label = dept === unit.east ? 'east' : dept === unit.west ? 'west' : null;
          const row = rows.find((r: Row) => (label === null ? r.department == null || r.department === '' : [dept, label].includes(r.department)));
          expect(row?.claims, String(label)).toBe(members.length);
          expectStats(row, members, String(label));
        }
      });

      it('a filter on the person, of the reader and of a measure, and the grand total', async () => {
        const claims = await claimsOf(who);
        const east = claims.filter((c) => departmentOf.get(c.owner_id) === unit.east);
        const filtered = await query(who, { measures: DURATIONS, runtimeFilter: { department: unit.east } });
        expectStats(filtered.rows[0], east, 'filtered');
        const answer = await query(who, { dimensions: ['department'], measures: ['avg_days', 'east_avg_days'], totals: { groupings: [[]] } });
        const total = answer.totals[0].rows[0];
        expect(total.avg_days).toBeCloseTo(statsOf(claims).avg_days!, 9);
        expect(total.east_avg_days).toBeCloseTo(statsOf(east).avg_days!, 9);
      });
    });

    it('a claim approved by somebody the reader may not read names neither them nor their department', async () => {
      const answer = await query('own', { dimensions: ['approver_department'], measures: ['claims', 'sum_days'] });
      const byDepartment = (row: Row) => String(row.approver_department);
      // Beside the claim nobody approved, which carries no duration.
      expect(answer.rows.find((r: Row) => byDepartment(r) === RESTRICTED)).toMatchObject({ claims: 2, sum_days: 2 });
      expect(JSON.stringify(answer.rows)).not.toContain(unit.west);
      expect(JSON.stringify(answer.rows)).not.toContain('west');
      // The reader of everybody is told, so the department is what is asked here.
      expect(JSON.stringify((await query('every', { dimensions: ['approver_department'], measures: ['claims'] })).rows)).toMatch(new RegExp(`west|${unit.west}`));
      // A filter on what they may not read selects nothing.
      expect((await query('own', { measures: ['claims'], runtimeFilter: { approver_department: unit.west } })).rows).toEqual([{ claims: 0 }]);
    });
  });
}
