// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stored rows that carry the name of a position or permission set about to
 * be created or deleted, counted for the metadata door, which refuses it
 * (`protocol-held-name.ts`, `@objectstack/metadata-protocol`).
 *
 * The rows are read as the system, in every organization: the definition is
 * the environment's, so a holder in any organization counts, whether or not the
 * author can read that row. The store counts assignments and grants;
 * pending invitations are read, because each stores its positions as a list.
 *
 * What the refusal may SAY follows the writer's own read ({@link writerContext}):
 * the number only when that read reaches every counted row, and the names of the
 * holders it reaches. Anyone else is told that assignments exist, no number.
 *
 * ## Which rows count
 *
 *  - **A position**: every `sys_user_position` row naming it. A row outside its
 *    validity window counts too: it still names the position, and its window
 *    can be edited.
 *    A pending, unexpired invitation that places its invitee into the position
 *    is counted apart: accepting it stores such a row. It is read as
 *    `business-unit-pending-invitation-delete-refusal.ts` reads one.
 *    For a delete, a standing position that declares this name in `renamedFrom`
 *    is told too, and whether its carry takes every one of these along.
 *  - **A permission set**: the `sys_user_permission_set` rows that would read
 *    the new set, by the resolution rule the authorization resolver grants
 *    through (ADR-0150 D3/D8):
 *      - a grant bound to the package the set lands in;
 *      - a grant bound to no package, when nothing holds the name yet;
 *      - a grant bound to another package that no longer holds the set, when
 *        the rule would read it onto the new one: that package's namespace is
 *        the landing package's, or it has none the registry knows.
 *    A grant another package still answers is that package's, and never counts.
 *    Nor, for a create, does a position that names the set: declaring a
 *    position before the sets it binds is ordinary authoring. For a delete the
 *    positions that hand the set out are told beside the grants
 *    ({@link positionsHandingOut}).
 */

import {
  bindCatalogNameHolderReaders,
  catalogNameHolderReaderOf,
  positionGrantedSets,
  resolveCatalogReference,
  resolveUserAuthzGrants,
  securityCatalogReaderOf,
  type CatalogNameHolderReader,
  type CatalogNameHolders,
  type SecurityCatalogEntry,
  type SecurityCatalogReader,
} from '@objectstack/core';
import { isMissingTableError } from '@objectstack/types';
import {
  INVITATION_OBJECT,
  INVITATION_PLACEMENT_FIELD,
  PENDING_INVITATION_STATUS,
  isBeforeExpiry,
} from './business-unit-pending-invitation-delete-refusal.js';
import { GRANT_OBJECT, GRANT_SET_NAME_FIELD } from './grant-permission-set-name.js';
import { readPlacementIntent } from './invitation-placement.js';
import { positionHolderMoveRecorder } from './position-holder-moves.js';
import { POSITION_ASSIGNMENT_OBJECT, POSITION_FIELD } from './position-catalog-refusal.js';
import { renameTakingHolders, standingPositions, type PositionRenameCarryReads } from './position-renamed-holder-carry.js';

const GRANT_PACKAGE_FIELD = 'permission_set_package';
const SYSTEM_CTX = { isSystem: true } as const;

type HeldNameLogger = { warn?: (message: string, meta?: Record<string, unknown>) => void };

/** The engine members the counts read. */
interface HeldNameEngine {
  find(object: string, query: Record<string, unknown>): Promise<unknown>;
  update(object: string, data: unknown, options?: unknown): Promise<unknown>;
  aggregate(object: string, query: Record<string, unknown>, options: Record<string, unknown>): Promise<unknown>;
  getSchema?(name: string): unknown;
  registry?: PositionRenameCarryReads['registry'] & {
    packageScopedHoldersOf?(type: string, name: string, caller: null, options: { includeDisabledPackages: true }): readonly string[];
    getEnvironmentScopedItem?(type: string, name: string): unknown;
    getPackage?(id: string): unknown;
  };
}

/** The alias the counts answer under. */
const COUNT_ALIAS = 'held';

/** A read of `object`, or `none` where the table is not provisioned. */
async function readOr<T>(object: string, none: T, read: () => Promise<unknown>): Promise<T> {
  try {
    const answer = await read();
    return Array.isArray(answer) ? answer as T : none;
  } catch (error) {
    if (isMissingTableError(error, object)) return none;
    throw error;
  }
}

/** How many rows match, counted by the store, per value of `groupBy` when one is given. */
function countRows(engine: HeldNameEngine, object: string, where: Record<string, unknown>, groupBy?: string, context: Record<string, unknown> = SYSTEM_CTX): Promise<Array<Record<string, unknown>>> {
  return readOr<Array<Record<string, unknown>>>(object, [], () => engine.aggregate(
    object,
    { where, ...(groupBy ? { groupBy: [groupBy] } : {}), aggregations: [{ function: 'count', field: 'id', alias: COUNT_ALIAS }] },
    { context },
  ));
}

const total = (rows: Array<Record<string, unknown>>): number => rows.reduce((sum, row) => sum + (Number(row[COUNT_ALIAS]) || 0), 0);

/** How many holders are read for their names: as many as the refusal names. */
const NAMES_READ = 5;

/**
 * The writer's own grants, from the shared resolver, with no active
 * organization, so a read answers what this person's standing reaches and no
 * more. `undefined` when no user is named.
 */
async function writerContext(engine: HeldNameEngine, actor: string | undefined): Promise<Record<string, unknown> | undefined> {
  return actor ? { ...(await resolveUserAuthzGrants(engine, actor)), userId: actor } : undefined;
}

/**
 * What the writer's own read answers, or `none`. A read the writer is not
 * permitted is the ordinary case and stays quiet; any other failure is
 * reported, and withholds: the refusal stands either way.
 */
async function toldTo<T>(logger: HeldNameLogger | undefined, object: string, none: T, read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== 'PERMISSION_DENIED') {
      logger?.warn?.(
        `[security] could not read which '${object}' rows the writer may see; the refusal of the new name stands, and tells no number or name`,
        { error: (error as Error)?.message ?? String(error) },
      );
    }
    return none;
  }
}

/** What the refusal may tell the writer of the `count` rows `where` matches. */
async function disclosure(
  engine: HeldNameEngine, logger: HeldNameLogger | undefined, object: string, where: Record<string, unknown>, count: number, actor: string | undefined,
): Promise<Pick<CatalogNameHolders, 'countDisclosable' | 'visibleHolders'>> {
  if (count === 0) return {};
  return toldTo(logger, object, {}, async () => {
    const context = await writerContext(engine, actor);
    if (!context) return {};
    const reached = total(await countRows(engine, object, where, undefined, context));
    return {
      countDisclosable: reached >= count,
      visibleHolders: reached > 0 ? await toldTo(logger, 'sys_user', [], () => visibleHolderNames(engine, object, where, context)) : [],
    };
  });
}

/** The display names of the first holders `where` matches that the writer may read. */
async function visibleHolderNames(engine: HeldNameEngine, object: string, where: Record<string, unknown>, context: Record<string, unknown>): Promise<string[]> {
  const readable = await engine.find(object, {
    where, fields: ['id', 'user_id'], orderBy: [{ field: 'id', order: 'asc' }], limit: NAMES_READ, context,
  });
  const userIds = [...new Set((Array.isArray(readable) ? readable : []).map((row) => row.user_id).filter(Boolean))];
  if (userIds.length === 0) return [];
  const users = await engine.find('sys_user', { where: { id: { $in: userIds } }, fields: ['id', 'name', 'email'], limit: NAMES_READ, context });
  return (Array.isArray(users) ? users : [])
    .map((user) => user.name || user.email)
    .filter((label): label is string => typeof label === 'string' && label !== '');
}

/** How many live invitations place their invitee into the position on acceptance. */
async function pendingInvitationsNaming(engine: HeldNameEngine, name: string, context: Record<string, unknown> = SYSTEM_CTX): Promise<number> {
  // A deployment composed without the identity objects invites nobody.
  if (!engine.getSchema?.(INVITATION_OBJECT)) return 0;
  const now = Date.now();
  // The store drops the expired and the unplaced; `positions` is a stored list,
  // which no predicate reads the same way on every driver, so it is read here.
  const rows = await readOr<Array<Record<string, unknown>>>(INVITATION_OBJECT, [], () => engine.find(INVITATION_OBJECT, {
    where: { status: PENDING_INVITATION_STATUS, expires_at: { $gt: new Date(now).toISOString() }, [INVITATION_PLACEMENT_FIELD]: { $ne: null } },
    fields: ['id', 'expires_at', INVITATION_PLACEMENT_FIELD, 'positions'],
    context,
  }));
  return rows.filter((row) => isBeforeExpiry(row.expires_at, now) && readPlacementIntent(row)?.positions.includes(name)).length;
}

/** The assignments that carry a new position's name, and the invitations that would add one. */
export function positionNameHolders(engine: HeldNameEngine, logger?: HeldNameLogger): CatalogNameHolderReader {
  return async ({ name, packageId, removing, actor }): Promise<CatalogNameHolders> => {
    const where = { [POSITION_FIELD]: name };
    const count = total(await countRows(engine, POSITION_ASSIGNMENT_OBJECT, where));
    const pendingInvitations = await pendingInvitationsNaming(engine, name);
    // A rename moves holders and never an invitation (`position-renamed-holder-carry.ts`).
    const catalog = removing && count + pendingInvitations > 0 ? securityCatalogReaderOf(engine) : undefined;
    const renamed = catalog && await renameTakingHolders(engine, { catalog }, { name, packageId });
    return {
      object: POSITION_ASSIGNMENT_OBJECT,
      count,
      ...(await disclosure(engine, logger, POSITION_ASSIGNMENT_OBJECT, where, count, actor)),
      ...(renamed ? { renamedTo: { name: renamed.to, takesAll: renamed.takesEveryHolder && pendingInvitations === 0 } } : {}),
      pendingInvitations,
      pendingInvitationsDisclosable: pendingInvitations > 0 && await toldTo(logger, INVITATION_OBJECT, false, async () => {
        const context = await writerContext(engine, actor);
        return context !== undefined && await pendingInvitationsNaming(engine, name, context) >= pendingInvitations;
      }),
    };
  };
}

/** The package a catalog entry is held by, or `null` for the environment's own. */
const packageOf = (entry: SecurityCatalogEntry): string | null =>
  entry.packageId && entry.packageId !== 'sys_metadata' ? entry.packageId : null;

/** The positions whose holders are granted this package's set of the name: they would name nothing once it is gone. */
async function positionsHandingOut(catalog: SecurityCatalogReader, name: string, packageId: string | null): Promise<string[]> {
  const out: string[] = [];
  for (const position of await catalog.list('position')) {
    const { sets } = await positionGrantedSets(catalog, position);
    const named = sets.find((set) => set.name === name);
    if (!named) continue;
    const reached = await resolveCatalogReference(catalog, 'permission', name, named.scope);
    if (reached.status === 'resolved' && packageOf(reached.entry) === packageId) out.push(position.name);
  }
  return out.sort();
}

/** The grants a new permission set's name answers (module header). */
export function permissionSetNameHolders(engine: HeldNameEngine, logger?: HeldNameLogger): CatalogNameHolderReader {
  return async ({ name, packageId, removing, actor }): Promise<CatalogNameHolders> => {
    const catalog = securityCatalogReaderOf(engine);
    const positions = removing && catalog ? { positions: await positionsHandingOut(catalog, name, packageId) } : {};
    // One row per package the grants of this name are bound to.
    const groups = await countRows(engine, GRANT_OBJECT, { [GRANT_SET_NAME_FIELD]: name }, GRANT_PACKAGE_FIELD);
    if (total(groups) === 0) return { object: GRANT_OBJECT, count: 0, ...positions };
    const registry = engine.registry;
    // Who holds the name beside the definition in question: a removal is read as
    // if the removed one were gone already, so a delete is refused exactly where
    // creating the same set again would be.
    const holders = (registry?.packageScopedHoldersOf?.('permission', name, null, { includeDisabledPackages: true }) ?? [])
      .filter((id) => !(removing && id === packageId));
    const environmentHolds = !(removing && packageId === null) && Boolean(registry?.getEnvironmentScopedItem?.('permission', name));
    // The catalog's own answer too: a package's stored set can stand in the
    // metadata service alone, where the registry's holder read does not see it.
    const catalogHolds = async (): Promise<boolean> => {
      if (!catalog) return false;
      if (!removing) return (await resolveCatalogReference(catalog, 'permission', name)).status !== 'not-found';
      return (await catalog.list('permission')).some((entry) => entry.name === name && packageOf(entry) !== packageId);
    };
    const unheld = holders.length === 0 && !environmentHolds && !(await catalogHolds());
    const namespaceOf = (id: string | null): string | undefined => {
      const row = id === null ? undefined : registry?.getPackage?.(id) as { manifest?: { namespace?: unknown } } | undefined;
      const namespace = row?.manifest?.namespace;
      return typeof namespace === 'string' && namespace !== '' ? namespace : undefined;
    };
    const readsNewSet = (column: unknown): boolean => {
      const bound = typeof column === 'string' && column.trim() !== '' ? column.trim() : null;
      if (bound !== null && bound === packageId) return true;
      // Read as a grant with no package from here on: another holder answers it.
      if (!unheld) return false;
      const namespace = namespaceOf(bound);
      return namespace === undefined || namespace === namespaceOf(packageId);
    };
    const held = groups.filter((group) => readsNewSet(group[GRANT_PACKAGE_FIELD]));
    const count = total(held);
    if (count === 0) return { object: GRANT_OBJECT, count, ...positions };
    const where = {
      [GRANT_SET_NAME_FIELD]: name,
      $or: held.map((group) => ({ [GRANT_PACKAGE_FIELD]: group[GRANT_PACKAGE_FIELD] ?? null })),
    };
    return { object: GRANT_OBJECT, count, ...positions, ...(await disclosure(engine, logger, GRANT_OBJECT, where, count, actor)) };
  };
}

/**
 * Bind both counts to the engine, where the metadata door reads them
 * (`catalogNameHolderReaderOf`, `@objectstack/core`), and the record of the
 * holders a rename moved (`position-holder-moves.ts`). With no count bound the
 * door judges nothing, so a protocol that reads another engine than the one
 * bound here is said at boot. Returns false when nothing was bound or that other
 * engine shows no count; a protocol that shows no engine is taken as this one's.
 */
export function bindHeldCatalogNameReaders(engine: HeldNameEngine, protocol?: unknown, logger?: HeldNameLogger): boolean {
  const bound = bindCatalogNameHolderReaders(engine, {
    position: positionNameHolders(engine, logger),
    permission: permissionSetNameHolders(engine, logger),
    // [#44074] An undo of a save that renamed a position also moves the holders back.
    // Whether an old name is in use again is the carry's own reading, so both answer alike.
    recordPositionMoves: positionHolderMoveRecorder(engine, async (name) => {
      const catalog = securityCatalogReaderOf(engine);
      if (!catalog) throw new Error('no security catalog is bound to the engine, so whether the position name is in use cannot be read');
      return (await standingPositions(engine, catalog)).has(name);
    }),
  });
  const read = (protocol as { engine?: unknown } | null | undefined)?.engine;
  const inForce = bound && (read === undefined || catalogNameHolderReaderOf(read, 'position') !== undefined);
  if (!inForce) {
    logger?.warn?.(
      '[security] the metadata door reads no count of the assignments that name a position or a permission set: its ' +
        'engine is not the one this plugin bound the count to. Creating one under a name still assigned, or deleting one that is, is NOT refused.',
    );
  }
  return inForce;
}
