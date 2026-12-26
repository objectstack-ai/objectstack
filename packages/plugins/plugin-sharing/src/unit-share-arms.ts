// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0170 D3, D4] What the sharing gates do with a grant row that names a
 * business unit: one arm in the read scope, one in the update scope, one look
 * in the edit check, and the rule's name on a record's share list.
 *
 * A unit row a sharing rule wrote admits a person when its unit is among the
 * person's own ({@link CallerUnits}): in `direct` for a `business_unit` row, in
 * `reach` for a `unit_and_subordinates` row, each under the organization the
 * row carries. {@link unitLeaves} states that match once, as the
 * `UnitSharedRecordIds` leaf, and every gate here is built from it:
 *
 *  - the scopes carry the leaves themselves, so a list, a count, an aggregate
 *    and a predicate update answer from the whole set, in the database;
 *  - the edit check asks the leaves' own inner read
 *    ({@link UnitSharedRecordIds.innerRead}) about the records at hand, so
 *    ⛔ no predicate on a unit row is written by hand here.
 *
 * A person with no unit has no leaf: their scope is the one they had before,
 * and the edit check reads no grant row for them.
 *
 * ## One operation, one reading of the units
 *
 * Every function here takes a {@link CallerUnits} its caller made for this one
 * operation. ⛔ Never keep one, or an answer of one, beyond it: a person who has
 * left a unit has no access through it at the next operation.
 *
 * ## Only where the storage says it can
 *
 * {@link unitGrantsCount} says whether unit rows count on an object. Where they
 * do not, there is no unit arm, the units are not read, and the read answers
 * with the other arms: ⛔ never an error, and never person rows in their place.
 */

import { UnitSharedRecordIds } from '@objectstack/spec/data';
import type { RecordShare } from '@objectstack/spec/contracts';
import { driverEvaluatesFixedReadLeaf } from '@objectstack/objectql';
import type { CallerUnits, CallerUnitsLog } from './caller-units.js';
import type { SharingEngine } from './sharing-service.js';

/** System-elevated context for the reads of the grant table and the rules. */
const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** Names nobody and no unit: the inputs of the leaf {@link unitGrantsCount} asks the engine about, which is never evaluated. */
const PROBE = 'unit-share-arm-probe';

/**
 * Do unit rows count on `object`? Only where the engine says the leaf falls in
 * neither class it cannot serve (`fixedReadLeafClassOf` answers `null`) and the
 * object's driver declares it in `supports.fixedReadLeaves`.
 *
 * It takes a positive answer to both. An engine that cannot say, one that
 * throws and an object with no driver all answer `false`. That is the other
 * way round from the person arm (`SharingService.shareGrantsInertReason`),
 * which is written when the engine cannot say: every engine that runs sharing
 * knew that leaf before the switch, and none has to know this one.
 *
 * Asked per call, never cached: a datasource binding can change after boot.
 */
export function unitGrantsCount(
  engine: Pick<SharingEngine, 'fixedReadLeafClassOf' | 'getDriverForObject'>,
  object: string,
): boolean {
  try {
    const leaf = UnitSharedRecordIds.read({
      object, user: PROBE, recipientType: 'business_unit', organization: null, units: [PROBE],
    });
    return engine.fixedReadLeafClassOf?.(leaf) === null
      && driverEvaluatesFixedReadLeaf(engine.getDriverForObject?.(object), 'UnitSharedRecordIds');
  } catch {
    return false;
  }
}

/** Whose units, on which object, and at which access levels: every level when `accessLevels` is left out. */
export interface UnitGrantQuestion {
  readonly object: string;
  readonly userId: string;
  readonly accessLevels?: readonly string[];
}

/**
 * The records of `object` shared with a unit of the person, as leaves: one per
 * row type and organization, and none for a person with no unit or on an object
 * where unit rows do not count. Neither set of a listed organization is empty
 * ({@link CallerUnits.of} lists no other), so no leaf is built without a unit.
 */
async function unitLeaves(
  engine: SharingEngine,
  units: CallerUnits,
  { object, userId, accessLevels }: UnitGrantQuestion,
): Promise<UnitSharedRecordIds[]> {
  if (!unitGrantsCount(engine, object)) return [];
  return (await units.of(userId)).flatMap(({ organization, direct, reach }) =>
    ([['business_unit', direct], ['unit_and_subordinates', reach]] as const).map(([recipientType, ids]) => {
      const inputs = { object, user: userId, recipientType, organization, units: ids };
      return accessLevels === undefined
        ? UnitSharedRecordIds.read(inputs)
        : UnitSharedRecordIds.write({ ...inputs, accessLevels });
    }));
}

/** The unit arms of a sharing scope, each a disjunct beside the person arm. */
export async function unitShareArms(
  engine: SharingEngine,
  units: CallerUnits,
  question: UnitGrantQuestion,
): Promise<Array<{ id: { $in: UnitSharedRecordIds } }>> {
  return (await unitLeaves(engine, units, question)).map((leaf) => ({ id: { $in: leaf } }));
}

/**
 * Which of `recordIds` a unit row admits the person to: the same match as
 * {@link unitShareArms}, asked about known records in one read.
 */
export async function recordsSharedWithUnits(
  engine: SharingEngine,
  units: CallerUnits,
  question: UnitGrantQuestion,
  recordIds: readonly string[],
): Promise<ReadonlySet<string>> {
  const reads = (await unitLeaves(engine, units, question)).map((leaf) => UnitSharedRecordIds.innerRead(leaf));
  if (reads.length === 0 || recordIds.length === 0) return new Set();
  const { table, column } = reads[0]!;
  const rows = await engine.find(table, {
    where: {
      [column]: { $in: [...recordIds] },
      $or: reads.map(({ equals, memberOf }) => ({
        ...equals,
        ...Object.fromEntries(Object.entries(memberOf).map(([field, values]) => [field, { $in: [...values] }])),
      })),
    },
    fields: [column],
    // Any row answers for one record; for a list, a record may have one per rule and unit.
    ...(recordIds.length === 1 ? { limit: 1 } : {}),
    context: SYSTEM_CTX,
  });
  return new Set((Array.isArray(rows) ? rows : []).map((row) => String(row?.[column])));
}

/**
 * `shares` with `rule_name` on every row a sharing rule wrote, so a list can
 * say which rule gives a unit its access without a read of its own. One read,
 * and none where no rule wrote a row.
 *
 * A stored rule's rows carry its row id, a declared rule's its name, so an id
 * no stored rule has is itself the name. When the rules cannot be read the list
 * is still the list: it is answered without the names, and that is said.
 */
export async function withRuleNames(
  engine: SharingEngine,
  shares: readonly RecordShare[],
  log?: CallerUnitsLog,
): Promise<RecordShare[]> {
  const ruleOf = (share: RecordShare) => (share.source === 'rule' && share.source_id ? String(share.source_id) : null);
  const ids = [...new Set(shares.map(ruleOf).filter((id) => id !== null))];
  if (ids.length === 0) return [...shares];
  let rules: Array<{ id?: unknown; name?: unknown }>;
  try {
    rules = await engine.find('sys_sharing_rule', {
      where: { id: { $in: ids } }, fields: ['id', 'name'], limit: ids.length, context: SYSTEM_CTX,
    });
  } catch (err) {
    log?.warn?.('[sharing] the names of the sharing rules behind a record\'s shares could not be read; the shares are listed without them', {
      error: err instanceof Error ? err.message : String(err),
    });
    return [...shares];
  }
  const names = new Map((Array.isArray(rules) ? rules : [])
    .filter((rule) => typeof rule?.name === 'string' && rule.name !== '')
    .map((rule) => [String(rule.id), rule.name as string]));
  return shares.map((share) => {
    const id = ruleOf(share);
    return id === null ? share : { ...share, rule_name: names.get(id) ?? id };
  });
}
