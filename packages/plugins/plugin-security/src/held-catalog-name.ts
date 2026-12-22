// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stored rows that carry the name of a NEW position or permission set, counted
 * for the metadata door, which refuses such a create
 * (`protocol-held-name.ts`, `@objectstack/metadata-protocol`).
 *
 * The rows are read as the system, in every organization: the definition is
 * the environment's, so a holder in any organization
 * counts, whether or not the author can read that row.
 *
 * The count is every holder's. The NAMES beside it are only those the writer
 * may read: the rows and the people are read again under the writer's own
 * grants ({@link visibleHolderNames}), and a holder either read leaves out is
 * counted and never named.
 *
 * ## Which rows count
 *
 *  - **A position**: every `sys_user_position` row naming it. A row outside its
 *    validity window counts too: it still names the position, and its window
 *    can be edited.
 *    A pending, unexpired invitation that places its invitee into the position
 *    is counted apart: accepting it stores such a row. It is read as
 *    `business-unit-pending-invitation-delete-refusal.ts` reads one.
 *  - **A permission set**: the `sys_user_permission_set` rows that would read
 *    the new set, by the resolution rule the authorization resolver grants
 *    through (ADR-0150 D3/D8):
 *      - a grant bound to the package the set lands in;
 *      - a grant bound to no package, when nothing holds the name yet;
 *      - a grant bound to another package that no longer holds the set, when
 *        the rule would read it onto the new one: that package's namespace is
 *        the landing package's, or it has none the registry knows.
 *    A grant another package still answers is that package's, and never counts.
 *    Nor does a position that names the set: declaring a position before the
 *    sets it binds is ordinary authoring.
 */

import {
  bindCatalogNameHolderReaders,
  resolveCatalogReference,
  resolveUserAuthzGrants,
  securityCatalogReaderOf,
  type CatalogNameHolderReader,
  type CatalogNameHolders,
} from '@objectstack/core';
import { isMissingTableError } from '@objectstack/types';
import {
  INVITATION_OBJECT,
  PENDING_INVITATION_STATUS,
  isBeforeExpiry,
} from './business-unit-pending-invitation-delete-refusal.js';
import { GRANT_OBJECT, GRANT_SET_NAME_FIELD } from './grant-permission-set-name.js';
import { readPlacementIntent } from './invitation-placement.js';
import { POSITION_ASSIGNMENT_OBJECT, POSITION_FIELD } from './position-catalog-refusal.js';

const GRANT_PACKAGE_FIELD = 'permission_set_package';
const SYSTEM_CTX = { isSystem: true } as const;

/** The engine members the counts read. */
interface HeldNameEngine {
  find(object: string, query: Record<string, unknown>): Promise<unknown>;
  getSchema?(name: string): unknown;
  registry?: {
    packageScopedHoldersOf?(type: string, name: string, caller: null, options: { includeDisabledPackages: true }): readonly string[];
    getEnvironmentScopedItem?(type: string, name: string): unknown;
    getPackage?(id: string): unknown;
  };
}

/** The rows of `object` whose `field` is `name`; none where the table is not provisioned. */
async function rowsNaming(engine: HeldNameEngine, object: string, field: string, name: string, fields: string[]): Promise<Array<Record<string, unknown>>> {
  try {
    const rows = await engine.find(object, { where: { [field]: name }, fields, context: SYSTEM_CTX });
    return Array.isArray(rows) ? rows : [];
  } catch (error) {
    if (isMissingTableError(error, object)) return [];
    throw error;
  }
}

/** How many holders are read for their names: the refusal names fewer. */
const NAMES_READ = 5;

/**
 * The display names of `rows`' holders that `actor` may read. The writer's
 * grants come from the shared resolver, with no active organization, so the
 * reads answer what this person's standing reaches and no more; an actor that
 * is no user, or a read that is refused, names nobody.
 */
async function visibleHolderNames(engine: HeldNameEngine, object: string, rows: Array<Record<string, unknown>>, actor: string | undefined): Promise<string[]> {
  if (!actor || rows.length === 0) return [];
  try {
    const context = { ...(await resolveUserAuthzGrants(engine, actor)), userId: actor };
    const readable = await engine.find(object, {
      where: { id: { $in: rows.map((row) => row.id) } }, fields: ['id', 'user_id'], limit: NAMES_READ, context,
    });
    const userIds = [...new Set((Array.isArray(readable) ? readable : []).map((row) => row.user_id).filter(Boolean))];
    if (userIds.length === 0) return [];
    const users = await engine.find('sys_user', { where: { id: { $in: userIds } }, fields: ['id', 'name', 'email'], limit: NAMES_READ, context });
    return (Array.isArray(users) ? users : [])
      .map((user) => user.name || user.email)
      .filter((label): label is string => typeof label === 'string' && label !== '');
  } catch {
    return [];
  }
}

/** How many live invitations place their invitee into the position on acceptance. */
async function pendingInvitationsNaming(engine: HeldNameEngine, name: string): Promise<number> {
  // A deployment composed without the identity objects invites nobody.
  if (!engine.getSchema?.(INVITATION_OBJECT)) return 0;
  const rows = await rowsNaming(
    engine, INVITATION_OBJECT, 'status', PENDING_INVITATION_STATUS, ['id', 'expires_at', 'business_unit_id', 'positions'],
  );
  const now = Date.now();
  return rows.filter((row) => isBeforeExpiry(row.expires_at, now) && readPlacementIntent(row)?.positions.includes(name)).length;
}

/** The assignments that carry a new position's name, and the invitations that would add one. */
export function positionNameHolders(engine: HeldNameEngine): CatalogNameHolderReader {
  return async ({ name, actor }): Promise<CatalogNameHolders> => {
    const rows = await rowsNaming(engine, POSITION_ASSIGNMENT_OBJECT, POSITION_FIELD, name, ['id']);
    return {
      object: POSITION_ASSIGNMENT_OBJECT,
      count: rows.length,
      visibleHolders: await visibleHolderNames(engine, POSITION_ASSIGNMENT_OBJECT, rows, actor),
      pendingInvitations: await pendingInvitationsNaming(engine, name),
    };
  };
}

/** The grants a new permission set's name answers (module header). */
export function permissionSetNameHolders(engine: HeldNameEngine): CatalogNameHolderReader {
  return async ({ name, packageId, actor }): Promise<CatalogNameHolders> => {
    const rows = await rowsNaming(engine, GRANT_OBJECT, GRANT_SET_NAME_FIELD, name, ['id', GRANT_PACKAGE_FIELD]);
    if (rows.length === 0) return { object: GRANT_OBJECT, count: 0 };
    const registry = engine.registry;
    const holders = registry?.packageScopedHoldersOf?.('permission', name, null, { includeDisabledPackages: true }) ?? [];
    // The catalog's own answer too: a package's stored set can stand in the
    // metadata service alone, where the registry's holder read does not see it.
    const catalog = securityCatalogReaderOf(engine);
    const unheld = holders.length === 0
      && !registry?.getEnvironmentScopedItem?.('permission', name)
      && (catalog === undefined || (await resolveCatalogReference(catalog, 'permission', name)).status === 'not-found');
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
    const held = rows.filter((row) => readsNewSet(row[GRANT_PACKAGE_FIELD]));
    return { object: GRANT_OBJECT, count: held.length, visibleHolders: await visibleHolderNames(engine, GRANT_OBJECT, held, actor) };
  };
}

/** Bind both counts to the engine, where the metadata door reads them (`catalogNameHolderReaderOf`, `@objectstack/core`). */
export function bindHeldCatalogNameReaders(engine: HeldNameEngine): boolean {
  return bindCatalogNameHolderReaders(engine, {
    position: positionNameHolders(engine),
    permission: permissionSetNameHolders(engine),
  });
}
