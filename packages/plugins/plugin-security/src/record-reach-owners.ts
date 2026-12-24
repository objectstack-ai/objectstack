// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0057 D1] The pre-upgrade list, the people who own records: a person's
 * records are a unit's while their membership of the unit is within its dates,
 * and in no other unit.
 *
 * The section names every person who owns records and has a membership outside
 * its dates, with the unit, the dates, the number of records on each object, and
 * who reached those records through the unit and does not reach them now.
 * Somebody who reaches them another way under the rules is not named: the whole
 * organization, a unit the person is in today, or the manager chain.
 *
 * The records are counted by the store, one grouped count for each object, and
 * no record is read. The reach itself is `record-reach-report.ts`'s.
 */

import type { RecordReachRepair, RecordReachUnit, RecordReachUser } from './record-reach-report.js';

/**
 * A person who owns records and has a membership outside its dates: their
 * records are not that unit's. One entry for each such membership.
 */
export interface RecordReachOwner extends RecordReachUser {
  /** The unit's organization; `null` where the unit carries none. */
  readonly organizationId: string | null;
  readonly organization: string | null;
  readonly unit: RecordReachUnit;
  readonly membership: 'ended' | 'not_begun';
  readonly effectiveFrom: string | null;
  readonly effectiveTo: string | null;
  /** The units whose records theirs are today; with none, no unit depth reaches them. */
  readonly inUnits: readonly RecordReachUnit[];
  /** How many records they own, on every object a record depth decides on, whatever the organization of the record. */
  readonly records: number;
  readonly recordsByObject: ReadonlyArray<{ readonly object: string; readonly records: number }>;
  /** Who reached these records through the unit and does not reach them now, with the objects. */
  readonly noLongerReachedBy: ReadonlyArray<RecordReachUser & { readonly read: readonly string[]; readonly write: readonly string[] }>;
  readonly repairs: readonly RecordReachRepair[];
}

/** One `sys_business_unit_member` row: the unit, and where today falls in its dates. */
export interface Membership {
  readonly userId: string;
  readonly unit: string;
  readonly dates: 'current' | 'ended' | 'not_begun';
  readonly from: string | null;
  readonly to: string | null;
}

/** What a depth reaches: units by id, and whether it follows the manager chain. */
export interface Reached {
  readonly organizationWide: boolean;
  readonly reports: boolean;
  readonly units: ReadonlySet<string>;
}

const dayOf = (iso: string | null): string => (iso === null ? '' : `${iso.slice(0, 16).replace('T', ' ')} UTC`);

/** A membership outside its dates, in words. */
const outsideDates = (unit: RecordReachUnit, { dates, from, to }: Pick<Membership, 'dates' | 'from' | 'to'>): string =>
  dates === 'ended' ? `The membership of '${unit.name}' ended on ${dayOf(to)}` : `The membership of '${unit.name}' begins on ${dayOf(from)}`;

export const correctDates = (unit: RecordReachUnit, membership: Pick<Membership, 'dates' | 'from' | 'to'>): RecordReachRepair => ({
  kind: 'correct_membership_dates', unit,
  text: `${outsideDates(unit, membership)}. If the person belongs to the unit today, correct ${membership.dates === 'ended' ? "'Effective To'" : "'Effective From'"} or clear it.`,
});

/** What to do about the records of a person whose membership of `unit` is outside its dates. */
export function ownerRepairs(unit: RecordReachUnit, membership: Membership, inUnits: readonly RecordReachUnit[]): RecordReachRepair[] {
  return [
    { kind: 'hand_over_records', unit, text: `If the records are to stay with '${unit.name}', hand them over: give them an owner who is in the unit today.` },
    correctDates(unit, membership),
    ...(inUnits.length > 0 ? [] : [{
      kind: 'move_person' as const, unit, text: 'If the person works in another unit, make them a member of it: their records count there.',
    }]),
  ];
}

/** The owner column a record depth is applied through (plugin-sharing's `OWNER_FIELD`). */
const OWNER_FIELD = 'owner_id';
/** How many people one count asks about. */
const PAGE = 500;

/** How many records of `objects` each of `owners` owns, counted by the store. */
async function countRecords(
  ql: any,
  objects: readonly string[],
  owners: readonly string[],
  tableAbsent: (object: string) => boolean,
): Promise<{ counts: Map<string, Map<string, number>>; uncounted: string[] }> {
  const counts = new Map<string, Map<string, number>>();
  const uncounted: string[] = [];
  for (const object of owners.length === 0 ? [] : objects) {
    if (tableAbsent(object)) continue;
    try {
      for (let i = 0; i < owners.length; i += PAGE) {
        const groups = await ql.aggregate(object, {
          where: { [OWNER_FIELD]: { $in: owners.slice(i, i + PAGE) } }, groupBy: [OWNER_FIELD],
          aggregations: [{ function: 'count', field: 'id', alias: 'record_count' }],
        }, { context: { isSystem: true } });
        for (const group of (Array.isArray(groups) ? groups : [])) {
          const [owner, records] = [String(group[OWNER_FIELD]), Number(group.record_count)];
          if (records > 0) counts.set(owner, (counts.get(owner) ?? new Map<string, number>()).set(object, records));
        }
      }
    } catch {
      // Said in the answer: one object that cannot be counted does not take the list away.
      uncounted.push(object);
    }
  }
  return { counts, uncounted };
}

/** Everyone above each of `userIds` on the manager chain. */
async function chainsOf(userIds: readonly string[], managersOf: OwnersInput['managersOf']): Promise<Map<string, ReadonlySet<string>>> {
  const managerOf = new Map<string, string | undefined>();
  for (let level = [...userIds]; level.length > 0;) {
    const read = await managersOf(level);
    for (const id of level) managerOf.set(id, read.get(id));
    level = [...new Set(level.flatMap((id) => managerOf.get(id) ?? []))].filter((id) => !managerOf.has(id));
  }
  return new Map(userIds.map((userId) => {
    const above = new Set<string>();
    for (let at = managerOf.get(userId); at !== undefined && !above.has(at); at = managerOf.get(at)) above.add(at);
    return [userId, above] as const;
  }));
}

/** What the section is worked out from. */
export interface OwnersInput {
  readonly ql: any;
  readonly memberships: ReadonlyMap<string, readonly Membership[]>;
  /** The objects whose records are counted. */
  readonly objects: readonly string[];
  readonly tableAbsent: (object: string) => boolean;
  /** Everybody who may reach a record, with each depth they hold; two depths of one `key` reach the same. */
  readonly people: ReadonlyArray<{
    readonly userId: string;
    readonly depths: ReadonlyArray<{ readonly object: string; readonly access: 'read' | 'write'; readonly key: string; readonly reach: () => { before: Reached; after: Reached } }>;
  }>;
  /** The manager of each of these people. */
  readonly managersOf: (userIds: readonly string[]) => Promise<ReadonlyMap<string, string | undefined>>;
}

/** One membership outside its dates whose person owns records, before anybody is named. */
interface OwnerOutsideDates {
  readonly membership: Membership;
  readonly records: ReadonlyMap<string, number>;
  /** The objects each person no longer reaches these records on, by person. */
  readonly lostTo: Map<string, { read: Set<string>; write: Set<string> }>;
}

/** The people who own records and have a membership outside its dates, and who no longer reaches them (module doc). */
export async function readOwnersOutsideDates(input: OwnersInput): Promise<{ owners: OwnerOutsideDates[]; uncounted: string[] }> {
  const { memberships } = input;
  const outside = [...memberships.values()].flat().filter(({ dates }) => dates !== 'current');
  const { counts, uncounted } = await countRecords(input.ql, input.objects, [...new Set(outside.map(({ userId }) => userId))], input.tableAbsent);
  const owners = outside.flatMap((membership): OwnerOutsideDates[] => {
    const records = counts.get(membership.userId);
    return records ? [{ membership, records, lostTo: new Map() }] : [];
  });
  if (owners.length === 0) return { owners, uncounted };

  const byUnit = new Map<string, OwnerOutsideDates[]>();
  for (const owner of owners) byUnit.set(owner.membership.unit, [...(byUnit.get(owner.membership.unit) ?? []), owner]);
  const chains = await chainsOf([...new Set(owners.map(({ membership }) => membership.userId))], input.managersOf);
  /** Whether `after` reaches the records of `owner` without this membership. */
  const stillReaches = (after: Reached, owner: string, person: string): boolean =>
    after.organizationWide || (after.reports && chains.get(owner)!.has(person))
    || memberships.get(owner)!.some(({ dates, unit }) => dates === 'current' && after.units.has(unit));

  for (const { userId, depths } of input.people) {
    const reaches = new Map<string, { before: Reached; after: Reached }>();
    for (const { object, access, key, reach } of depths) {
      const { before, after } = reaches.get(key) ?? reach();
      reaches.set(key, { before, after });
      // A depth over the whole organization names no unit: the ones it narrows to are the ones the membership was for.
      for (const unit of before.organizationWide ? after.units : before.units) {
        for (const { membership, records, lostTo } of byUnit.get(unit) ?? []) {
          if (membership.userId === userId || !records.has(object) || stillReaches(after, membership.userId, userId)) continue;
          const lost = lostTo.get(userId) ?? { read: new Set<string>(), write: new Set<string>() };
          lost[access].add(object);
          lostTo.set(userId, lost);
        }
      }
    }
  }
  return { owners, uncounted };
}
