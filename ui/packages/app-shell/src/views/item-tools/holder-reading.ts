// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Who holds an item whose real dependents are holders, not metadata edges —
 * the second half of the References tab's answer for a permission set or a
 * position (objectstack#41198).
 *
 * ## Why the references scan alone is not an answer for these types
 *
 * `client.references(type, name)` answers "what in the metadata graph points
 * at this item". What actually distributes a permission set is not in that
 * graph: the audience anchor `everyone` binding an app's `isDefault` set, a
 * position's `permissionSets` list, and direct `sys_user_permission_set`
 * grants. A position is held through `sys_user_position` rows, or implicitly
 * for the two audience anchors. So an empty scan of a set every member holds
 * read "Safe to delete" — and deleting it takes what it grants from every
 * member. The panel says only what was measured; this module measures the
 * holders.
 *
 * ## Which types are read here, and why the table is explicit
 *
 * {@link HOLDER_READ_TYPES} lists the types whose holders are read. The scan
 * hook (`useReferencesScan`) consults it by the item's type, so the panel never
 * guesses which copy applies: a type listed here gets a holder reading on its
 * loaded state, every other type keeps the generic copy. Add a type here only
 * with a reader that measures its runtime dependents.
 *
 * ## The reads
 *
 * The same reads Setup's assigned-users section makes
 * (`metadata-admin/AssignedUsersSection.tsx`), by the set's NAME:
 *
 *  - the positions whose definition names the set in `permissionSets`
 *    (ADR-0131 D4), from the registry's served `position` items — the
 *    `everyone` / `guest` anchors among them are implicit memberships, so they
 *    are reported as bindings, not counted as people;
 *  - the direct grants, `sys_user_permission_set` rows whose `permission_set`
 *    names the set;
 *  - the holders of every explicit distributing position, `sys_user_position`.
 *
 * A name more than one package holds is read by the name alone here, so the
 * count may include another holder's grants: it can say more people than hold
 * this set, never fewer, which is the safe direction for a screen read right
 * before a delete.
 *
 * Any failed read rejects: the hook turns it into the panel's error arm, which
 * asserts nothing about deletion. ⛔ A failed holder read is never an empty one.
 */

/** The audience anchors (ADR-0090 D5/D9): implicit memberships, reported as bindings rather than counted. */
export const AUDIENCE_ANCHORS: readonly string[] = Object.freeze(['everyone', 'guest']);

/** The junction that grants a permission set to a user directly, by the set's name. */
const DIRECT_GRANT_OBJECT = 'sys_user_permission_set';
/** The junction that places a user in a position. */
const POSITION_HOLDER_OBJECT = 'sys_user_position';
/** One page of holder rows. A full page reads as "at least this many" ({@link HolderReading.capped}). */
export const HOLDER_ROW_PAGE = 500;

/**
 * What the holder read measured.
 *
 * - `anchors`: the audience anchors that hold the item — for a permission set,
 *   the anchors whose definition binds it; for a position, the position itself
 *   when it is an anchor.
 * - `positions`: the explicit (non-anchor) positions that distribute a
 *   permission set, by name with the served label. Empty for a position.
 * - `people`: the distinct users who hold it, directly or through an explicit
 *   position. Anchor members are not enumerated.
 * - `capped`: a holder read filled its page, so `people` is a lower bound.
 */
export interface HolderReading {
  readonly anchors: readonly string[];
  readonly positions: readonly { readonly name: string; readonly label?: string }[];
  readonly people: number;
  readonly capped: boolean;
}

/** Does the reading name any holder at all? */
export function isHeld(reading: HolderReading): boolean {
  return reading.anchors.length > 0 || reading.positions.length > 0 || reading.people > 0;
}

/** The metadata client calls a holder read makes. */
export interface HolderReadClient {
  list<T = unknown>(type: string): Promise<T[]>;
}

/** The data adapter calls a holder read makes — `find` as `DataSource` declares it. */
export interface HolderReadAdapter {
  find(object: string, params: Record<string, unknown>): Promise<unknown>;
}

type HolderReader = (client: HolderReadClient, adapter: HolderReadAdapter, name: string) => Promise<HolderReading>;

/** The rows of a `find()` answer: `QueryResult.data`, or a bare array (fakes at this seam answer with one). */
function rowsOf(res: unknown): Record<string, unknown>[] {
  if (Array.isArray(res)) return res as Record<string, unknown>[];
  const data = (res as { data?: unknown } | null | undefined)?.data;
  return Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
}

function userIdsOf(rows: readonly Record<string, unknown>[]): string[] {
  const out: string[] = [];
  for (const row of rows) {
    const uid = row?.user_id;
    if (uid === undefined || uid === null || uid === '') continue;
    out.push(String(uid));
  }
  return out;
}

async function readPermissionSetHolders(
  client: HolderReadClient,
  adapter: HolderReadAdapter,
  name: string,
): Promise<HolderReading> {
  const [positions, grantRes] = await Promise.all([
    client.list<{ name?: unknown; label?: unknown; permissionSets?: unknown }>('position'),
    adapter.find(DIRECT_GRANT_OBJECT, { $filter: { permission_set: name }, $top: HOLDER_ROW_PAGE }),
  ]);
  const anchors: string[] = [];
  const explicit: { name: string; label?: string }[] = [];
  for (const p of positions ?? []) {
    if (typeof p?.name !== 'string' || !p.name) continue;
    if (!Array.isArray(p.permissionSets) || !p.permissionSets.includes(name)) continue;
    if (AUDIENCE_ANCHORS.includes(p.name)) {
      if (!anchors.includes(p.name)) anchors.push(p.name);
    } else if (!explicit.some((e) => e.name === p.name)) {
      explicit.push(typeof p.label === 'string' && p.label.trim() ? { name: p.name, label: p.label } : { name: p.name });
    }
  }
  const grants = rowsOf(grantRes);
  const assignments = explicit.length
    ? rowsOf(
        await adapter.find(POSITION_HOLDER_OBJECT, {
          $filter: { position: { $in: explicit.map((e) => e.name) } },
          $top: HOLDER_ROW_PAGE,
        }),
      )
    : [];
  const people = new Set([...userIdsOf(grants), ...userIdsOf(assignments)]);
  return {
    anchors,
    positions: explicit,
    people: people.size,
    capped: grants.length >= HOLDER_ROW_PAGE || assignments.length >= HOLDER_ROW_PAGE,
  };
}

async function readPositionHolders(
  _client: HolderReadClient,
  adapter: HolderReadAdapter,
  name: string,
): Promise<HolderReading> {
  // An anchor is held implicitly by its whole audience; its rows are not the membership.
  if (AUDIENCE_ANCHORS.includes(name)) return { anchors: [name], positions: [], people: 0, capped: false };
  const rows = rowsOf(
    await adapter.find(POSITION_HOLDER_OBJECT, { $filter: { position: name }, $top: HOLDER_ROW_PAGE }),
  );
  return { anchors: [], positions: [], people: new Set(userIdsOf(rows)).size, capped: rows.length >= HOLDER_ROW_PAGE };
}

/** The types whose holders are read, and the reader for each (module doc). */
export const HOLDER_READ_TYPES: Readonly<Record<string, HolderReader>> = Object.freeze({
  permission: readPermissionSetHolders,
  position: readPositionHolders,
});

/** The holder reader for `type`, or `undefined` when the type's dependents are its metadata references alone. */
export function holderReaderFor(type: string): HolderReader | undefined {
  return Object.prototype.hasOwnProperty.call(HOLDER_READ_TYPES, type) ? HOLDER_READ_TYPES[type] : undefined;
}
