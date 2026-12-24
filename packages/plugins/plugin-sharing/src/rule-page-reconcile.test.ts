// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A rule's whole pass holds a bounded number of its grants at a time, reads
 * each of them a bounded number of times, and still ends on exactly the grants
 * the rule warrants.
 *
 * Both passes are driven through their port, so every read and write is
 * counted: the stored-rule pass (`reconcileRuleInPages`) and the declared-rule
 * pass across organizations. The same passes over a real engine and driver are
 * in `sharing-rule-reconcile-paging-39851.test.ts` and
 * `declared-rule-backfill.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import type { SharingRuleRow } from '@objectstack/spec/contracts';

import {
  DECLARED_RULE_RECONCILE_PAGE,
  RECONCILE_GROUP_PAIRS,
  pairGroups,
  readGroupGrants,
  reconcileDeclaredRuleAcrossOrganizations,
  type DeclaredRuleReconcileHalf,
} from './declared-rule-reconcile.js';
import { reconcileRuleInPages } from './rule-page-reconcile.js';

type Row = Record<string, any>;

const ORG = 'org_1';
const OBJECT = 'deal';
const SCOPE = { source: 'rule', source_id: 'rule_1' };
const recordId = (i: number) => `rec_${String(i).padStart(5, '0')}`;
const userIds = (count: number) => Array.from({ length: count }, (_, i) => `usr_${String(i).padStart(5, '0')}`);

const rule = (over: Partial<SharingRuleRow> = {}): SharingRuleRow => ({
  id: 'rule_1', name: 'won', label: 'Won', object_name: OBJECT, criteria: { stage: 'won' },
  recipient_type: 'position', recipient_id: 'sales', access_level: 'read', active: true, organization_id: ORG,
  ...over,
} as SharingRuleRow);

/** The conditions the passes send: equality, `$in`, `$gt`, `$and` and `$or`. */
function matches(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([key, want]) => {
    if (key === '$and') return (want as Row[]).every((arm) => matches(row, arm));
    if (key === '$or') return (want as Row[]).some((arm) => matches(row, arm));
    if (want && typeof want === 'object') {
      if ('$in' in want) return (want.$in as unknown[]).includes(row[key]);
      return String(row[key]) > String(want.$gt);
    }
    return row[key] === want;
  });
}

/** Records and grants in memory, with every read counted. */
function world(records: Row[], recipients: string[]) {
  const grants = new Map<string, Row>();
  const reads: Array<{ object: string; filter: Row; limit: number; rows: number }> = [];
  let written = 0;
  /** Ids spread over the id order, as random ones are: neighbours in it belong to unrelated records. */
  const grantId = (n: number) => `shr_${String((n * 7919) % 1_000_003).padStart(7, '0')}`;
  const store = (record_id: string, recipient_id: string, over: Row = {}) => {
    const id = grantId(++written);
    grants.set(id, { id, ...SCOPE, object_name: OBJECT, organization_id: ORG, record_id, recipient_id, access_level: 'read', ...over });
    return id;
  };
  const hooks: { beforeFind?: (object: string, nth: number) => void; beforeGrant?: (record: string, user: string) => void } = {};
  const table = (object: string): Row[] => (object === OBJECT ? records : [...grants.values()]);
  const port = {
    find: async (object: string, options: Row) => {
      hooks.beforeFind?.(object, reads.filter((r) => r.object === object).length + 1);
      const { filter, limit, orderBy } = options as { filter: Row; limit: number; orderBy: Array<{ field: string }> };
      const inOrder = (a: Row, b: Row) => {
        const by = orderBy.find(({ field }) => a[field] !== b[field]);
        return by ? (a[by.field] < b[by.field] ? -1 : 1) : 0;
      };
      const rows = table(object).filter((row) => matches(row, filter))
        .sort(inOrder).slice(0, limit).map((row) => ({ ...row }));
      reads.push({ object, filter, limit, rows: rows.length });
      return rows;
    },
    count: async (object: string, options: Row) => table(object).filter((row) => matches(row, options.filter)).length,
  };
  const grant = async (record: string, user: string, level: string): Promise<'granted'> => {
    hooks.beforeGrant?.(record, user);
    const [kept, ...rest] = [...grants.values()].filter((g) => g.record_id === record && g.recipient_id === user);
    for (const row of rest) grants.delete(row.id);
    if (kept) grants.set(kept.id, { ...kept, access_level: level });
    else store(record, user, { access_level: level });
    return 'granted';
  };
  const revoke = async (id: string) => { grants.delete(id); };
  return {
    port, grants, reads, hooks, store,
    /** `record:user:level` of every stored row, sorted. */
    held: () => [...grants.values()].map((g) => `${g.record_id}:${g.recipient_id}:${g.access_level}`).sort(),
    grantRowsRead: () => reads.filter((r) => r.object !== OBJECT).reduce((sum, r) => sum + r.rows, 0),
    /** The records named by each read of a group's grants, not its later pages. */
    groups: () => reads.map((r) => r.filter.record_id?.$in as string[] | undefined).filter((ids) => ids !== undefined),
    stored: (r: SharingRuleRow = rule(), over: Row = {}) => reconcileRuleInPages({
      grants: port,
      records: port,
      grantScope: SCOPE,
      desiredGrants: async () => (r.recipient_type === 'field'
        ? { everyone: null, ofRow: (row: Row) => new Set<string>(row.owner ? [row.owner] : []) }
        : { everyone: new Set(recipients), ofRow: () => new Set(recipients) }),
      grant: (record: string, user: string) => grant(record, user, r.access_level),
      revoke,
      criteriaRefused: () => false,
      ...over,
    }, r),
    declared: (half: DeclaredRuleReconcileHalf, r: SharingRuleRow = rule(), over: Row = {}, projections = [r]) => reconcileDeclaredRuleAcrossOrganizations({
      ...port,
      getSchema: () => ({ fields: { id: {}, stage: {}, organization_id: { type: 'text' } } }),
      isInert: () => false,
      recipientsOnRow: () => [],
      expandRecipient: async () => recipients,
      grant: (_rule, record, user) => grant(record, user, r.access_level),
      revoke,
      warn: () => {},
      ...over,
    }, projections, { half }),
  };
}

const won = (count: number): Row[] =>
  Array.from({ length: count }, (_, i) => ({ id: recordId(i), stage: 'won', organization_id: ORG }));

/** Every record granted to every recipient, a record at a time. */
function standing(records: number, users: number) {
  const recipients = userIds(users);
  const w = world(won(records), recipients);
  for (let i = 0; i < records; i++) for (const user of recipients) w.store(recordId(i), user);
  return w;
}

describe('pairGroups', () => {
  const widths = (rows: number[]) => [...pairGroups(rows, (n) => n)];

  it('cuts where the next row would pass the bound, keeps order, and never splits a row', () => {
    const half = RECONCILE_GROUP_PAIRS / 2;
    expect(widths([half, half, 1])).toEqual([[half, half], [1]]);
    expect(widths([1, RECONCILE_GROUP_PAIRS + 1, 1])).toEqual([[1], [RECONCILE_GROUP_PAIRS + 1], [1]]);
    expect(widths([])).toEqual([]);
  });
});

describe('readGroupGrants', () => {
  it('reads every grant on the named records, and only those, across more than one read', async () => {
    const w = standing(4, 3);
    w.store(recordId(1), 'usr_elsewhere', { object_name: 'another_object' });
    w.store(recordId(1), 'usr_other_rule', { source_id: 'rule_2' });
    const rows = await readGroupGrants(
      { ...w.port, pageSize: 2 }, SCOPE, OBJECT, [recordId(1), recordId(2)], 1, ['id', 'record_id', 'recipient_id'],
    );
    expect(rows.map((r) => `${r.record_id}:${r.recipient_id}`).sort())
      .toEqual([1, 2].flatMap((i) => userIds(3).map((user) => `${recordId(i)}:${user}`)));
    expect(w.reads.map((r) => r.rows)).toEqual([2, 2, 2, 0]);
  });
});

describe('the stored-rule pass', () => {
  it('holds at most a group of grants, and reads each standing grant twice', async () => {
    // [#44693] Just past one group (25 records × 400 people fill one), so it
    // spans two and stays well inside the 5 s limit on a loaded runner.
    const [RECORDS, USERS] = [26, 400];
    const w = standing(RECORDS, USERS);

    expect(await w.stored()).toEqual({
      matchedRecords: RECORDS, expandedUsers: USERS, grantsCreated: 0, grantsUpdated: 0, grantsRevoked: 0, grantsRefused: 0, skipped: 0,
    });

    expect(Math.max(...w.reads.map((r) => r.rows))).toBe(RECONCILE_GROUP_PAIRS);
    const groups = new Set(w.groups().map((ids) => ids!.join()));
    expect([...groups].map((ids) => ids.split(',').length)).toEqual([25, 1]);
    expect(w.grantRowsRead()).toBe(2 * RECORDS * USERS);
  });

  it('a record shared with more people than a group holds is written whole', async () => {
    const recipients = userIds(RECONCILE_GROUP_PAIRS + 5);
    const w = world(won(2), recipients);
    w.hooks.beforeGrant = () => { throw new Error('stop at the first write'); };
    await expect(w.stored()).rejects.toThrow('stop at the first write');
    expect(w.groups()).toEqual([[recordId(0)]]);
  });

  it('ends on the grants the rule warrants: missing, stale, at another level and repeated', async () => {
    const w = world([...won(3), { id: 'rec_lost', stage: 'lost' }], ['usr_a', 'usr_b']);
    w.store(recordId(0), 'usr_a');
    w.store(recordId(0), 'usr_b', { access_level: 'edit' });
    w.store(recordId(1), 'usr_a');
    w.store(recordId(1), 'usr_a');
    w.store(recordId(1), 'usr_former');
    w.store('rec_lost', 'usr_a');
    w.store('rec_lost', 'usr_a');
    w.store('rec_deleted', 'usr_b');

    // Three grants withdrawn, the one stored as two rows counted once.
    expect(await w.stored()).toMatchObject({ grantsCreated: 3, grantsUpdated: 2, grantsRevoked: 3 });

    expect(w.held()).toEqual([0, 1, 2].flatMap((i) => [`${recordId(i)}:usr_a:read`, `${recordId(i)}:usr_b:read`]));
  });

  it('a `field` rule follows the person each record names', async () => {
    const w = world([
      { id: 'rec_1', stage: 'won', owner: 'usr_new' }, { id: 'rec_2', stage: 'won' }, { id: 'rec_3', stage: 'won', owner: 'usr_new' },
    ], []);
    w.store('rec_1', 'usr_old');
    w.store('rec_2', 'usr_old');
    const field = rule({ recipient_type: 'field', recipient_id: 'owner' });

    expect(await w.stored(field))
      .toMatchObject({ matchedRecords: 3, expandedUsers: 1, grantsCreated: 2, grantsRevoked: 2 });
    expect(w.held()).toEqual(['rec_1:usr_new:read', 'rec_3:usr_new:read']);
  });

  it('a refused grant is counted and the rest are written', async () => {
    const w = world(won(3), ['usr_a']);
    const outcomes = ['refused', 'internal', 'granted'];
    expect(await w.stored(rule(), { grant: async () => outcomes.shift() }))
      .toMatchObject({ grantsRefused: 1, skipped: 1, grantsCreated: 1 });
  });

  it('a rule that may sweep nowhere matches nothing: its grants are withdrawn and none is written', async () => {
    const w = standing(3, 2);
    expect(await w.stored(rule(), { records: null })).toMatchObject({ matchedRecords: 0, grantsRevoked: 6, grantsCreated: 0 });
    expect(w.held()).toEqual([]);
  });

  it('recipients that cannot be read withdraw nothing', async () => {
    const w = standing(3, 2);
    await expect(w.stored(rule(), { desiredGrants: async () => { throw new Error('no answer'); } })).rejects.toThrow('no answer');
    expect(w.held()).toHaveLength(6);
  });

  it('a read that fails part-way leaves the pages before it settled and the rest as they were', async () => {
    const STALE = DECLARED_RULE_RECONCILE_PAGE + 200;
    const w = world([], ['usr_a']);
    for (let i = 0; i < STALE; i++) w.store(recordId(i), 'usr_a');
    // One page of grants asks for its records twice: the count that corroborates an empty page reads nothing.
    w.hooks.beforeFind = (object, nth) => { if (object === OBJECT && nth === 2) throw new Error('disk I/O error'); };

    await expect(w.stored()).rejects.toThrow('disk I/O error');

    expect(w.held()).toHaveLength(200);
  });

  it('criteria confirmed unreadable part-way withdraw every grant, the ones a page already kept included', async () => {
    const w = standing(DECLARED_RULE_RECONCILE_PAGE + 200, 1);
    w.hooks.beforeFind = (object, nth) => { if (object === OBJECT && nth === 2) throw new Error('refused'); };

    expect(await w.stored(rule(), { criteriaRefused: () => true }))
      .toMatchObject({ matchedRecords: 0, grantsRevoked: DECLARED_RULE_RECONCILE_PAGE + 200, grantsCreated: 0 });
    expect(w.held()).toEqual([]);
  });

  it('a record the hooks shared between the read of its grant and of itself keeps the grant', async () => {
    const records = [{ id: 'rec_1', stage: 'lost' }];
    const w = world(records, ['usr_a']);
    w.store('rec_1', 'usr_a');
    w.hooks.beforeFind = (object) => { if (object === OBJECT) records[0]!.stage = 'won'; };
    expect(await w.stored()).toMatchObject({ grantsRevoked: 0, grantsCreated: 0 });
    expect(w.held()).toEqual(['rec_1:usr_a:read']);
  });
});

describe('the declared-rule pass', () => {
  it('reads each standing grant once in the revoke half and once in the grant half, a group at a time', async () => {
    // [#44693] Just past one group (25 records × 400 people fill one), so it
    // spans two and stays well inside the 5 s limit on a loaded runner.
    const [RECORDS, USERS] = [26, 400];
    const w = standing(RECORDS, USERS);

    expect(await w.declared('revoke')).toMatchObject({ grantsRevoked: 0, changedDuringPass: 0 });
    expect(w.grantRowsRead()).toBe(RECORDS * USERS);
    expect(w.groups()).toEqual([]);

    expect(await w.declared('grant')).toMatchObject({ matchedRecords: RECORDS, expandedUsers: USERS, grantsCreated: 0, changedDuringPass: 0 });
    expect(w.grantRowsRead()).toBe(2 * RECORDS * USERS);
    expect(w.groups().map((ids) => ids!.length)).toEqual([25, 1]);
  });

  it('the revoke half only narrows: it withdraws and lowers, and leaves a missing grant to the grant half', async () => {
    const w = world([...won(2), { id: 'rec_lost', stage: 'lost', organization_id: ORG }], ['usr_a', 'usr_b']);
    w.store(recordId(0), 'usr_a', { access_level: 'edit' });
    w.store(recordId(1), 'usr_former');
    w.store('rec_lost', 'usr_a');

    expect(await w.declared('revoke')).toMatchObject({ grantsCreated: 0, grantsUpdated: 1, grantsRevoked: 2, changedDuringPass: 0 });
    expect(w.held()).toEqual([`${recordId(0)}:usr_a:read`]);

    expect(await w.declared('grant')).toMatchObject({ grantsCreated: 3, grantsRevoked: 0 });
    expect(w.held()).toHaveLength(4);
  });

  it('a grant that lowering brought back, after the hooks revoked it, is withdrawn', async () => {
    const records = won(1);
    const w = world(records, ['usr_a']);
    const id = w.store(recordId(0), 'usr_a', { access_level: 'edit' });
    // The record stops matching, and its hook revokes the grant, just before the lowering write lands.
    w.hooks.beforeGrant = () => { records[0]!.stage = 'lost'; w.grants.delete(id); };

    expect(await w.declared('revoke')).toMatchObject({ grantsRevoked: 1, changedDuringPass: 1 });
    expect(w.held()).toEqual([]);
  });
});

describe('the place a pass keeps', () => {
  /** A place that starts after `after` and records what it is told. */
  const placeAt = (after?: string) => {
    const said: string[] = [];
    return { said, place: { after, settled: async (record: string) => { said.push(record); } } };
  };

  it.each(['stored', 'declared'] as const)('%s: says each group once it is settled, and the end of each page', async (kind) => {
    // 400 people on a record: a group is 25 records, and the last one is alone.
    const w = world(won(26), userIds(400));
    const { said, place } = placeAt();
    await (kind === 'stored' ? w.stored(rule(), { place }) : w.declared('grant', rule(), { place }));
    expect(said).toEqual([recordId(24), recordId(25)]);
    expect(w.grants.size).toBe(26 * 400);
  });

  it.each(['stored', 'declared'] as const)('%s: writes only after its place, and withdraws before it too', async (kind) => {
    const w = world(won(60), userIds(1));
    w.store(recordId(3), 'usr_gone');
    const { said, place } = placeAt(recordId(39));
    await (kind === 'stored' ? w.stored(rule(), { place }) : w.declared('both', rule(), { place }));
    expect(w.held()).toEqual(Array.from({ length: 20 }, (_, i) => `${recordId(40 + i)}:usr_00000:read`));
    expect(said).toEqual([recordId(59)]);
  });

  it('says nothing past a group whose grants could not be written', async () => {
    const w = world(won(26), userIds(400));
    w.hooks.beforeGrant = (record) => { if (record === recordId(25)) throw new Error('refused by the database'); };
    const { said, place } = placeAt();
    await expect(w.stored(rule(), { place })).rejects.toThrow('refused by the database');
    expect(said).toEqual([recordId(24)]);
  });

  it('stands still from the first organization that failed, while the others are settled to the end', async () => {
    const other = 'org_2';
    const records = won(27).map((row, i) => (i % 2 ? { ...row, organization_id: other } : row));
    const w = world(records, userIds(400));
    w.hooks.beforeGrant = (record) => { if (record === recordId(1)) throw new Error('refused by the database'); };
    const { said, place } = placeAt();
    await expect(w.declared('grant', rule(), { place }, [rule(), rule({ organization_id: other })])).rejects.toThrow('refused by the database');
    expect(said).toEqual([]);
    expect(w.held().filter((g) => g.startsWith(recordId(26)))).toHaveLength(400);
  });
});
