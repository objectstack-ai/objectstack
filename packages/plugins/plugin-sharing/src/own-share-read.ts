// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0111 D5, ADR-0170 D4] A person's own read of `sys_record_share`.
 *
 * ## What a person without a sharing capability is served
 *
 * The rows that name them, the rows they granted, and the rows a sharing rule
 * wrote to one of their business units (`unit-grant-reader.ts` says which). A
 * caller with no person behind it is served nothing. A holder of
 * `manage_sharing`, or of the legacy `manage_platform_settings`, is served the
 * whole table, and a system read is not looked at.
 *
 * ## "Granted to me"
 *
 * The console's Granted to Me list, and any client that asks the same way,
 * filters on `recipient_id` = the caller's own id. Read literally, that misses
 * what reaches the caller through a business unit, whose row names the unit. So
 * the server answers that one conjunct, where it pins the CALLER'S OWN id, with
 * both: the rows that name them and the rows that reach them through a unit. It
 * is the shape of the approvals inbox's "waiting on me" (`splitWaitingOnCaller`
 * in `plugin-approvals`, #32442, record 6849636735), and no filter token is
 * added. It holds for an administrator too, whose list is then their own and
 * not the table.
 *
 * Only a conjunct the caller wrote is answered so. One under `$or` or `$not`,
 * one that names another id, and one inside a scope a policy added (its
 * `'policy'` provenance mark) stay exactly as written, and so does the
 * caller's own id in any other spelling than a plain value or `{ $eq }`.
 *
 * ⛔ So every scope the platform adds to a read of this table carries the
 * `'policy'` mark: a conjunct without one is read as the caller's.
 *
 * ## Units
 *
 * They are read once per read of the table, for a caller this module asks about
 * alone: never for a system read, nor for an administrator's list that does not
 * ask what is granted to them. When they cannot be read the person has none
 * ({@link CallerUnits}), so both answers above are the person's own rows, and
 * for a person in no unit every filter is the one it was before.
 */

import { filterSubtreeProvenanceOf, markFilterSubtreeProvenance, type FilterSubtreeProvenance } from '@objectstack/spec/data';
import type { CallerUnits } from './caller-units.js';
import { unitGrantFilters } from './unit-grant-reader.js';

/** The table this module scopes. */
export const OWN_SHARE_READ_OBJECT = 'sys_record_share';

/** The capabilities whose holder reads every row. */
const READS_EVERY_ROW = ['manage_sharing', 'manage_platform_settings'];

/** Matches no row: the answer for a caller with no person behind it. */
const NOBODY = { id: '__deny_all__' } as const;

/** What the read's context says of its caller. */
export interface OwnShareReadCaller {
  readonly userId?: string;
  readonly systemPermissions?: readonly string[];
}

/** What a read of the table is narrowed to, and what its filter asks. */
export interface OwnShareRead {
  /** The read's filter, with "granted to me" answered; the same object when it did not ask, or the caller has no unit. */
  readonly where: unknown;
  /** The conjunct that confines the read to the caller's rows; `null` for a holder of a sharing capability. */
  readonly scope: Record<string, unknown> | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isEmpty = (value: unknown) => isRecord(value) && Object.keys(value).length === 0;

/** `recipient_id`'s condition, when it is an equality with `userId`: plain, or `{ $eq }`. */
const isOwnId = (value: unknown, userId: string): boolean =>
  value === userId || (isRecord(value) && Object.keys(value).length === 1 && value.$eq === userId);

/**
 * `where` with each conjunct that asks for the caller's own id as the recipient
 * taken out, or `null` when there is none. A conjunct is a key of the root, or
 * of a member of a `$and` that is itself one. A node that is rebuilt keeps the
 * provenance it had where it stood.
 */
function withoutGrantedToMe(where: unknown, callerWhere: unknown, userId: string): Record<string, unknown> | null {
  let asked = false;
  const walk = (node: unknown, inherited: FilterSubtreeProvenance | null): unknown => {
    const provenance = filterSubtreeProvenanceOf(node) ?? (node === callerWhere ? 'author' : inherited);
    if (!isRecord(node) || provenance === 'policy') return node;
    let changed = false;
    const kept: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === 'recipient_id' && isOwnId(value, userId)) {
        asked = changed = true;
      } else if (key === '$and' && Array.isArray(value)) {
        const arms = value.map((arm) => walk(arm, provenance));
        if (arms.every((arm, index) => arm === value[index])) {
          kept.$and = value;
        } else {
          changed = true;
          const left = arms.filter((arm, index) => arm === value[index] || !isEmpty(arm));
          if (left.length > 0) kept.$and = left;
        }
      } else {
        kept[key] = value;
      }
    }
    if (!changed) return node;
    return provenance === null ? kept : markFilterSubtreeProvenance(kept, provenance);
  };
  const rest = walk(where, null);
  return asked ? rest as Record<string, unknown> : null;
}

/**
 * How a non-system read of `sys_record_share` is narrowed. `callerWhere` is the
 * filter object the caller handed in, by reference, and `units` the units of
 * this one read: without them the answer is the person's own rows.
 */
export async function ownShareRead(
  caller: OwnShareReadCaller | undefined,
  where: unknown,
  callerWhere: unknown,
  units: CallerUnits | undefined,
): Promise<OwnShareRead> {
  const held = Array.isArray(caller?.systemPermissions) ? caller.systemPermissions : [];
  const everyRow = READS_EVERY_ROW.some((capability) => held.includes(capability));
  const userId = caller?.userId;
  if (!userId) return { where, scope: everyRow ? null : markFilterSubtreeProvenance({ ...NOBODY }, 'policy') };

  const rest = withoutGrantedToMe(where, callerWhere, userId);
  if (everyRow && rest === null) return { where, scope: null };

  const throughUnits = unitGrantFilters(await units?.of(userId) ?? []);
  return {
    where: rest === null || throughUnits.length === 0 ? where : grantedToMe(rest, userId, throughUnits),
    scope: everyRow
      ? null
      : markFilterSubtreeProvenance({ $or: [{ recipient_id: userId }, { granted_by: userId }, ...throughUnits] }, 'policy'),
  };
}

/** `rest`, and a row that names the caller or reaches them through a unit. */
function grantedToMe(
  rest: Record<string, unknown>,
  userId: string,
  throughUnits: ReadonlyArray<Record<string, unknown>>,
): Record<string, unknown> {
  const granted = markFilterSubtreeProvenance({ $or: [{ recipient_id: userId }, ...throughUnits] }, 'policy');
  return isEmpty(rest) ? granted : { $and: [rest, granted] };
}
