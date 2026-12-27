// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The reads a position's Members tab makes, through the console's data source
 * (`useAdapter`): ordinary data reads of the objects the server already
 * serves, the same reads Setup's holder list made (`PositionHoldersSection`),
 * so no route is added and the server decides what this caller may see.
 *
 *  - the position's `sys_user_position` rows, by the position's name;
 *  - the people those rows name (holder, granter, delegator) from `sys_user`,
 *    with each person's own department (`primary_business_unit_id`);
 *  - the departments' names from `sys_business_unit`, where the composition
 *    registers it;
 *  - the people the admin may add: the active organization's members
 *    (`readOrganizationMemberIds`, as the holder list read them), less the
 *    people the caller leaves out.
 *
 * A refused read of the rows or the people rejects: the tab says the read
 * failed, in the server's words, and never draws an empty list for it. A
 * refused read of department NAMES does not: a department then shows by its
 * id, which is what the row says, never a guess.
 */

import { readOrganizationMemberIds } from '../../../metadata-admin/organization-members.js';
import { MEMBER_OBJECT, MEMBER_PAGE_SIZE, MEMBER_POSITION_FIELD, memberRowsOf, truncatedAnswer, type MemberRow } from './membersModel.js';

/** The slice of a `DataSource` these reads use. */
export interface MembersReadSource {
  find(resource: string, params?: Record<string, unknown>): Promise<unknown>;
}

export const USER_OBJECT = 'sys_user';
export const UNIT_OBJECT = 'sys_business_unit';

/** One person, by what the tab shows of them. */
export interface MemberPerson {
  id: string;
  label: string;
  email: string;
  /** The person's own department (`primary_business_unit_id`), or `null`. */
  unitId: string | null;
}

/** One department, by what the tab shows of it. */
export interface MemberUnit {
  id: string;
  name: string;
}

function dataOf(res: unknown): Record<string, unknown>[] {
  const data = Array.isArray(res) ? res : (res as { data?: unknown } | null)?.data;
  return Array.isArray(data) ? (data.filter((r) => r && typeof r === 'object') as Record<string, unknown>[]) : [];
}

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function personOf(u: Record<string, unknown>): MemberPerson {
  const id = str(u.id);
  const label = str(u.name) || str(u.full_name) || str(u.display_name) || str(u.email) || id;
  const unit = str(u.primary_business_unit_id);
  return { id, label, email: str(u.email), unitId: unit || null };
}

/** The people `ids` name, by id. A refused read rejects. */
export async function readPeople(source: MembersReadSource, ids: readonly string[]): Promise<Map<string, MemberPerson>> {
  const out = new Map<string, MemberPerson>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return out;
  const res = await source.find(USER_OBJECT, { $filter: { id: { $in: unique } }, $top: MEMBER_PAGE_SIZE });
  for (const u of dataOf(res)) {
    const p = personOf(u);
    if (p.id) out.set(p.id, p);
  }
  return out;
}

/** The names of departments `ids`, by id; an empty map when the read is refused (module doc). */
export async function readUnitNames(source: MembersReadSource, ids: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return out;
  try {
    const res = await source.find(UNIT_OBJECT, { $filter: { id: { $in: unique } }, $top: MEMBER_PAGE_SIZE });
    for (const u of dataOf(res)) {
      const id = str(u.id);
      const name = str(u.name);
      if (id && name) out.set(id, name);
    }
  } catch {
    // Names only: the rows still say which department, by id.
  }
  return out;
}

/** Everything the tab draws, read once. */
export interface MembersData {
  rows: MemberRow[];
  /** The server holds more rows than were read. */
  truncated: boolean;
  people: Map<string, MemberPerson>;
  units: Map<string, string>;
}

/** Read the position's rows, the people they name and their departments' names. */
export async function readMembersData(
  source: MembersReadSource,
  position: string,
  opts: { unitsRegistered: boolean },
): Promise<MembersData> {
  const res = await source.find(MEMBER_OBJECT, {
    $filter: { [MEMBER_POSITION_FIELD]: position },
    $top: MEMBER_PAGE_SIZE,
  });
  const rows = memberRowsOf(res);
  const truncated = truncatedAnswer(res, dataOf(res).length);
  const people = await readPeople(
    source,
    rows.flatMap((r) => [r.userId, r.grantedBy ?? '', r.delegatedFrom ?? '']),
  );
  const unitIds = [
    ...rows.map((r) => r.businessUnitId ?? ''),
    ...[...people.values()].map((p) => p.unitId ?? ''),
  ];
  const units = opts.unitsRegistered ? await readUnitNames(source, unitIds) : new Map<string, string>();
  return { rows, truncated, people, units };
}

/**
 * One person's rows of `position`, read by person, so the answer is neither as
 * old as the tab's list nor short of what lies past its first page. A refused
 * read rejects.
 */
export async function readPersonAssignments(source: MembersReadSource, position: string, userId: string): Promise<MemberRow[]> {
  return memberRowsOf(
    await source.find(MEMBER_OBJECT, {
      $filter: { [MEMBER_POSITION_FIELD]: position, user_id: userId },
      $top: MEMBER_PAGE_SIZE,
    }),
  );
}

/** The people the admin may add, and whether the list stops short. */
export interface MemberCandidates {
  people: MemberPerson[];
  units: Map<string, string>;
  truncated: boolean;
}

/**
 * The people who may be added: the members of `organizationId` (or, where the
 * server judges no membership, every user), less those in `holding`.
 * A refused read rejects.
 */
export async function readCandidates(
  source: MembersReadSource,
  opts: { organizationId: string | null; holding: ReadonlySet<string>; unitsRegistered: boolean },
): Promise<MemberCandidates> {
  let filter: Record<string, unknown> | undefined;
  if (opts.organizationId) {
    const ids = await readOrganizationMemberIds(source as Parameters<typeof readOrganizationMemberIds>[0], opts.organizationId);
    const offered = ids.filter((id) => !opts.holding.has(id));
    if (offered.length === 0) return { people: [], units: new Map(), truncated: false };
    filter = { id: { $in: offered } };
  } else if (opts.holding.size > 0) {
    filter = { id: { $nin: [...opts.holding] } };
  }
  const res = await source.find(USER_OBJECT, { ...(filter ? { $filter: filter } : {}), $top: MEMBER_PAGE_SIZE });
  const raw = dataOf(res);
  const people = raw
    .map(personOf)
    .filter((p) => p.id && !opts.holding.has(p.id))
    .sort((a, b) => a.label.localeCompare(b.label));
  const units = opts.unitsRegistered
    ? await readUnitNames(source, people.map((p) => p.unitId ?? ''))
    : new Map<string, string>();
  return { people, units, truncated: truncatedAnswer(res, raw.length) };
}

/**
 * The departments an add may anchor its rows at, by name. `placeable` is the
 * caller's delegated report's list when it names one (a delegated
 * administrator anchors inside their own subtree), else `null` for every
 * department the caller may read. A refused read rejects.
 */
export async function readAnchorUnits(
  source: MembersReadSource,
  placeable: readonly string[] | null,
): Promise<MemberUnit[]> {
  if (placeable && placeable.length === 0) return [];
  const res = await source.find(UNIT_OBJECT, {
    ...(placeable ? { $filter: { id: { $in: [...placeable] } } } : {}),
    $top: MEMBER_PAGE_SIZE,
  });
  return dataOf(res)
    .map((u) => ({ id: str(u.id), name: str(u.name) || str(u.id) }))
    .filter((u) => u.id)
    .sort((a, b) => a.name.localeCompare(b.name));
}

const INVITATION_OBJECT = 'sys_invitation';

/**
 * Does a pending, unexpired invitation this caller can read place its invitee
 * into `position`? Read as the server reads one (`invitation-placement.ts`,
 * `@objectstack/plugin-security`): a business unit and the position's name.
 * An answer that cannot be read is `false`: the delete door still judges it.
 */
export async function isInvitedInto(
  source: { find(resource: string, params?: Record<string, unknown>): Promise<unknown> },
  position: string,
): Promise<boolean> {
  try {
    const res = await source.find(INVITATION_OBJECT, {
      $filter: { status: 'pending', expires_at: { $gt: new Date().toISOString() } },
      $top: MEMBER_PAGE_SIZE,
    });
    const rows = Array.isArray(res) ? res : (res as { data?: unknown } | null)?.data;
    return Array.isArray(rows) && rows.some((row) => Boolean(row?.business_unit_id) && positionsOf(row.positions).includes(position));
  } catch {
    return false;
  }
}

/** An invitation's stored `positions`: a list, its JSON text, or one bare name. */
function positionsOf(value: unknown): unknown[] {
  if (typeof value !== 'string') return Array.isArray(value) ? value : [];
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [value];
  }
}
