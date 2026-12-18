// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The rows `os migrate security-catalog-overlays` lists and deletes, and how it
 * deletes them (maintainer ruling letter B on #22371, record 6074838935,
 * amending item 1 of ruling A′, record 6073500921).
 *
 * ## The population
 *
 * Every active environment `sys_metadata` row (`state = 'active'`; on a
 * database the organization-ownership ceremony has not migrated, a row whose
 * physical `organization_id` holds a value is a legacy organization's and is
 * left out, ADR-0131 D6/D7) of type `permission`, `position` or (#35157)
 * `capability` — the plurals `permissions` / `positions` / `capabilities`
 * included, which the boot's load folds to the same
 * types — whose name a configured package holds, and which the cold boot holds
 * against that package. That is what the cold boot's catalog check refuses
 * (ADR-0048 N.3): the check meets the package-held names with what
 * `sys_metadata` hydration put in the registry, and hydration loads precisely
 * these rows. This module meets the SAME package-held reading, exported by the
 * engine for this purpose (`findPackageHeldSecurityCatalogNames`), with the
 * rows read directly, on a boot that hydrated nothing, and judges each row by
 * the boot's own per-row predicate (`findStoredSecurityCatalogRowHolders`) —
 * so it lists what the cold boot would refuse, and it holds no second reading
 * of "who holds a name" nor of "which row the boot refuses". One corner, by
 * reading (#42026 contract review N4): a permission set bound to a holder's
 * customization pair is judged by its base in either registration order; the
 * boot, where two namespaces' packages ship the name and the base registered
 * second, does not refuse that row, and the step still lists it.
 *
 * [#42026] A permission set bound to a package that declares a namespace of
 * its own — not the holder's, not a shared one (`base`, `system`, `sys`), and
 * not the holder's customization pair — is that package's own set, unless the
 * platform requests the name by its spelling: the boot does not refuse it, so
 * it is never listed and never deleted. Every other bound row of a held name
 * is listed: one of a package declaring no namespace or one the composition
 * does not list, of a co-owner of the holder's namespace, of a shared
 * namespace's package, and a position or capability of any package.
 *
 * ⛔ A draft row and an organization-scoped row are not loaded at boot and do
 * not refuse it, so they are never listed. ⛔ Nothing is adopted: `managed_by`
 * and `package_id` are never rewritten (the Discard Overlay scope ruled
 * 2026-08-20); a listed row is deleted, or left alone.
 *
 * ## The deletion: the engine's audited write path, wherever its door takes the row
 *
 * A row stored under the canonical type goes through the metadata protocol's
 * own delete, `deleteMetaItem` (the door `DELETE /api/v1/meta/:type/:name`):
 * one transaction that removes the row and appends a `sys_metadata_history`
 * tombstone, a `sys_metadata_audit` row, the mutation projector and the watch
 * event, the engine's audited write path the ruling chose (record
 * 6074838935). A row bound to a package names that package (`?package=`), and
 * goes first; a row bound to no package names none, as the step always did.
 * Which row went is read back by id rather than assumed.
 *
 * [#42026, #41357] ONE cell leaves that door: a row bound to no package, of a
 * name the door's delete naming no package counts two holders of beside a
 * package's OWN stored item (a permission set another namespace's package
 * keeps of the name, which the step never lists). That delete is refused `409`
 * naming both packages and removes no row, and the door has no other address
 * for the environment's unbound row. The cell is judged UP FRONT, before any
 * row is deleted, by the door's own count ({@link packagelessDeleteRefused}),
 * never by trying the door and falling back on its refusal. Such a row goes
 * through the repository beneath, addressed by its stored spelling, its name
 * and `package_id` NULL, as the `os migrate packageless-overlays` ceremony
 * removes the unbound row it moves (step 4): the same transaction and history
 * tombstone, without the audit row.
 *
 * A row stored under a legacy plural is out of that door's reach too: it folds the
 * type it is given to the canonical one before reading, and the audit trail
 * refuses a non-canonical type by design. So is a `capability` row (#35157):
 * the door reads the managed seal for a type that takes no overlay, and
 * refuses to remove it. Such a row goes through the layer
 * beneath it, the `SysMetadataRepository` delete, addressed by its stored
 * spelling, its name, its `package_id` and its checksum: the same transaction
 * and the same history tombstone (under the spelling the row carried), without
 * the audit row. Each outcome names the door it took.
 */

import type { SecurityCatalogType } from '@objectstack/core';

/** The command's own name, the `actor` its deletions record. */
export const SECURITY_CATALOG_OVERLAYS_ACTOR = 'os migrate security-catalog-overlays';

/**
 * The stored spellings of each catalog type the boot's load folds together.
 * [#35157] `capability` joins: an environment can store a capability since it
 * became runtime-creatable, and the cold boot refuses one held under a name a
 * configured package declares, so the remedy that refusal prescribes lists it.
 */
const STORED_TYPE_SPELLINGS: ReadonlyArray<readonly [string, SecurityCatalogType]> = [
  ['position', 'position'],
  ['positions', 'position'],
  ['permission', 'permission'],
  ['permissions', 'permission'],
  ['capability', 'capability'],
  ['capabilities', 'capability'],
];

/** One listed row. */
export interface SecurityCatalogOverlayRow {
  /** The `sys_metadata` row id. */
  readonly id: string;
  /** The type as stored: `permission` / `position` / `capability`, or a plural spelling. */
  readonly storedType: string;
  /** The catalog type the boot folds it to. */
  readonly catalogType: SecurityCatalogType;
  readonly name: string;
  /** The row's own package binding (`package_id`), `null` when it has none. */
  readonly packageId: string | null;
  /** The configured packages that hold the name and that the cold boot holds this row against — what it names as the incoming side. */
  readonly heldBy: readonly string[];
  /** The stored checksum, the optimistic lock a repository delete is taken under. */
  readonly checksum: string | null;
}

/** What a deletion did with one listed row. */
export type SecurityCatalogOverlayOutcome =
  | {
      readonly row: SecurityCatalogOverlayRow;
      readonly outcome: 'deleted';
      /** The write path the deletion took (module header). */
      readonly door: 'protocol.deleteMetaItem' | 'sys-metadata-repository';
    }
  | { readonly row: SecurityCatalogOverlayRow; readonly outcome: 'failed'; readonly error: string };

const SYSTEM = { context: { isSystem: true } } as const;

interface EngineLike {
  registry: unknown;
  find(object: string, query: Record<string, unknown>, options?: Record<string, unknown>): Promise<any[]>;
  getDriverForObject?(objectName: string): unknown;
}

function engineOf(kernel: { getService(name: string): unknown }): EngineLike {
  const engine = kernel.getService('objectql') as EngineLike | undefined;
  if (!engine || typeof engine.find !== 'function' || !engine.registry) {
    throw new Error(
      'No ObjectQL engine on this stack, so the package-held names cannot be read. '
      + 'Run this from the project root whose stack registers the ObjectQL engine.',
    );
  }
  return engine;
}

/** Every active row of one stored spelling, ordered by name then id. */
async function storedRows(engine: EngineLike, storedType: string): Promise<any[]> {
  const rows = await engine.find(
    'sys_metadata',
    { where: { type: storedType, state: 'active' } },
    SYSTEM,
  );
  return [...rows].sort((a, b) =>
    String(a.name).localeCompare(String(b.name)) || String(a.id).localeCompare(String(b.id)));
}

/**
 * The listed rows (module header, "The population"), positions first, then by
 * name, then by stored spelling (canonical first).
 *
 * @param kernel a kernel booted with the deployment's composition and WITHOUT
 *   `sys_metadata` hydration, its packages registered.
 * @param driver the stack's SQL driver, through which a legacy organization's
 *   rows are told apart on a database not yet migrated.
 */
export async function listSecurityCatalogOverlayRows(
  kernel: { getService(name: string): unknown },
  driver?: unknown,
): Promise<SecurityCatalogOverlayRow[]> {
  const engine = engineOf(kernel);
  const { findPackageHeldSecurityCatalogNames, findStoredSecurityCatalogRowHolders } = await import('@objectstack/objectql');
  const held = new Map<string, readonly string[]>();
  for (const entry of findPackageHeldSecurityCatalogNames(engine.registry as never)) {
    held.set(`${entry.catalogType}|${entry.name}`, entry.packageIds);
  }
  if (held.size === 0) return [];

  // [ADR-0131 D6/D7] On a database the ceremony has not migrated, a legacy
  // organization's rows are told apart by the physical column (the engine can
  // no longer name it); an unanswered read refuses the step.
  const { readLegacyOrganizationRows } = await import('@objectstack/metadata-core');
  const legacy = await readLegacyOrganizationRows(engine.getDriverForObject?.('sys_metadata') ?? driver);
  const listed: SecurityCatalogOverlayRow[] = [];
  for (const [storedType, catalogType] of STORED_TYPE_SPELLINGS) {
    for (const row of await storedRows(engine, storedType)) {
      if (legacy.has(String(row.id))) continue;
      const name = String(row.name);
      const holders = held.get(`${catalogType}|${name}`);
      if (!holders) continue;
      const packageId = typeof row.package_id === 'string' && row.package_id !== '' ? row.package_id : null;
      // [#42026] The cold boot's own per-row judgment: the holders it refuses
      // this row against. None — another namespace's package's own set — and
      // the boot does not refuse it, so it is not listed.
      const heldBy = findStoredSecurityCatalogRowHolders(engine.registry as never, { catalogType, name, packageId }, holders);
      if (heldBy.length === 0) continue;
      listed.push({
        id: String(row.id),
        storedType,
        catalogType,
        name,
        packageId,
        heldBy,
        checksum: typeof row.checksum === 'string' ? row.checksum : null,
      });
    }
  }
  const typeOrder: Record<SecurityCatalogType, number> = { position: 0, permission: 1, capability: 2 };
  return listed.sort((a, b) =>
    typeOrder[a.catalogType] - typeOrder[b.catalogType]
    || a.name.localeCompare(b.name)
    || Number(a.storedType !== a.catalogType) - Number(b.storedType !== b.catalogType)
    || a.id.localeCompare(b.id));
}

/** Which of `ids` are still stored. */
async function stillStored(engine: EngineLike, storedType: string, name: string, ids: readonly string[]): Promise<Set<string>> {
  const rows = await engine.find(
    'sys_metadata',
    { where: { type: storedType, name, state: 'active' } },
    SYSTEM,
  );
  const present = new Set(rows.map((r: any) => String(r.id)));
  return new Set(ids.filter((id) => present.has(id)));
}

/**
 * Whether a row's stored spelling is one the protocol's delete takes (module
 * header, "The deletion"): the canonical type. [#35157] A `capability` row
 * is not, in either spelling: its type takes no overlay (`supportsOverlay:
 * false`), so that door reads the managed seal over the package's capability
 * of the same name and refuses the removal (`refusePackagedBaseRemoval`),
 * where a position or permission set, whose types merge at read, takes the
 * #6960 carve-out. It goes through the repository beneath, as a legacy plural
 * does, removed as the environment's own runtime-created item.
 */
function doorSpelling(row: SecurityCatalogOverlayRow): boolean {
  return row.storedType === row.catalogType && row.catalogType !== 'capability';
}

/**
 * [#42026, #41357] Does the protocol's delete naming no package refuse the
 * unbound `row` — the one cell that leaves the door (module header)? The
 * door's own count (`ownItemHoldersRefusal`, metadata-protocol, asked by the
 * delete for an active row naming no package), over the same inputs, read
 * before any row is deleted:
 *
 *  - the shippers: the enabled packages whose registered item of the name the
 *    registry lists (`listItems`, which hides a disabled package's), as the
 *    door's `shippedArtifactsOf` reads them, minus the disabled ones;
 *  - the owners: the environment's active rows of the canonical type and the
 *    name, bound to an enabled package, that are that package's OWN item
 *    ({@link isOwnPackageItem}, the very verdict the door asks of each row,
 *    exported by `@objectstack/metadata-protocol`). A row this call deletes
 *    first (a listed row bound to a package) is gone when the unbound row's
 *    turn comes, so it is not counted;
 *  - refused when there is an owner and the two together are two packages or
 *    more. A type whose items are never a package's own (a position, a
 *    capability) has no owner, so it is never refused here.
 */
function packagelessDeleteRefused(
  engine: EngineLike,
  isOwnPackageItem: (engine: unknown, type: string, name: string, packageId: string | null | undefined, body?: unknown) => boolean,
  row: SecurityCatalogOverlayRow,
  activeRows: readonly any[],
  deleting: ReadonlySet<string>,
): boolean {
  const registry = engine.registry as {
    listItems?: (type: string) => unknown[];
    isPackageDisabled?: (packageId?: string) => boolean;
  };
  const disabled = (id: string) => registry.isPackageDisabled?.(id) === true;
  const owners = new Set<string>();
  for (const stored of activeRows) {
    if (deleting.has(String(stored.id)) || stored.type !== row.catalogType) continue;
    const packageId = typeof stored.package_id === 'string' && stored.package_id !== '' ? stored.package_id : null;
    if (packageId === null || disabled(packageId)) continue;
    if (isOwnPackageItem(engine, row.catalogType, row.name, packageId, stored.metadata ?? {})) owners.add(packageId);
  }
  if (owners.size === 0) return false;
  const shippers = new Set<string>();
  for (const item of registry.listItems?.(row.catalogType) ?? []) {
    const { name, _packageId: id } = (item ?? {}) as { name?: unknown; _packageId?: unknown };
    if (name !== row.name || typeof id !== 'string' || id === '' || id === 'sys_metadata' || disabled(id)) continue;
    shippers.add(id);
  }
  return shippers.size > 0 && new Set([...shippers, ...owners]).size >= 2;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Delete `rows` (module header, "The deletion"), one outcome per row, in the
 * order given: through the engine's audited write path, the protocol's
 * delete, but for the cell that door refuses and the spellings it cannot take,
 * which go through the repository beneath it without an audit row. Never
 * throws for a row: a refusal is that row's `failed` outcome, and the next row
 * is still tried.
 */
export async function deleteSecurityCatalogOverlayRows(
  kernel: { getService(name: string): unknown },
  rows: readonly SecurityCatalogOverlayRow[],
): Promise<SecurityCatalogOverlayOutcome[]> {
  const engine = engineOf(kernel);
  const protocol = kernel.getService('protocol') as {
    deleteMetaItem?: (request: Record<string, unknown>) => Promise<{ success?: boolean; reset?: boolean; message?: string }>;
  } | undefined;
  const outcomes = new Map<string, SecurityCatalogOverlayOutcome>();

  // [#42026] UP FRONT, before any row is deleted: which unbound rows the
  // door's delete naming no package refuses. Those, and the spellings the door
  // cannot take, go to the repository; every other row to the door.
  const { isOwnPackageItem } = await import('@objectstack/metadata-protocol');
  const { readLegacyOrganizationRows } = await import('@objectstack/metadata-core');
  const deleting = new Set(rows.map((row) => row.id));
  const repositoryPath = new Set<string>();
  let legacy: ReadonlyMap<string, string> | undefined;
  for (const row of rows) {
    if (!doorSpelling(row)) {
      repositoryPath.add(row.id);
      continue;
    }
    if (row.packageId !== null) continue;
    // [ADR-0131 D6/D7] The door reads the environment's rows: a legacy
    // organization's row is no holder.
    legacy ??= await readLegacyOrganizationRows(engine.getDriverForObject?.('sys_metadata'));
    const activeRows = (await engine.find('sys_metadata', { where: { type: row.catalogType, name: row.name, state: 'active' } }, SYSTEM))
      .filter((stored: any) => !legacy!.has(String(stored.id)));
    if (packagelessDeleteRefused(engine, isOwnPackageItem as never, row, activeRows, deleting)) repositoryPath.add(row.id);
  }

  // The protocol's door, one call per row: first every row bound to a package,
  // naming that package; then every row bound to none, naming none.
  const doorRows = rows.filter((row) => !repositoryPath.has(row.id));
  for (const row of [...doorRows.filter((r) => r.packageId !== null), ...doorRows.filter((r) => r.packageId === null)]) {
    if (typeof protocol?.deleteMetaItem !== 'function') {
      outcomes.set(row.id, { row, outcome: 'failed', error: 'No metadata protocol on this stack, so the row cannot be deleted through it.' });
      continue;
    }
    let refusal: string | undefined;
    try {
      const receipt = await protocol.deleteMetaItem({
        type: row.catalogType,
        name: row.name,
        state: 'active',
        ...(row.packageId !== null ? { packageId: row.packageId } : {}),
        actor: SECURITY_CATALOG_OVERLAYS_ACTOR,
      });
      if (receipt?.reset !== true) refusal = receipt?.message ?? 'the delete removed no row';
    } catch (error) {
      refusal = messageOf(error);
    }
    const remaining = await stillStored(engine, row.catalogType, row.name, [row.id]);
    outcomes.set(row.id, !remaining.has(row.id)
      ? { row, outcome: 'deleted', door: 'protocol.deleteMetaItem' }
      : { row, outcome: 'failed', error: refusal ?? 'the delete reported success, and the row is still stored' });
  }

  // The repository beneath that door, row by row, addressed by the row's own
  // binding: a legacy plural spelling, a capability, and the unbound row the
  // door's delete refuses.
  const beneath = rows.filter((row) => repositoryPath.has(row.id));
  if (beneath.length > 0) {
    const { SysMetadataRepository } = await import('@objectstack/metadata-protocol');
    const repository = new SysMetadataRepository({ engine: engine as never, orgLabel: 'env' });
    for (const row of beneath) {
      try {
        await repository.delete(
          { type: row.storedType, name: row.name, org: 'env' } as never,
          {
            // The repository's own lock: the stored checksum, and a null one
            // against a row that carries none (`lockAccepts`).
            parentVersion: row.checksum as string,
            actor: SECURITY_CATALOG_OVERLAYS_ACTOR,
            source: SECURITY_CATALOG_OVERLAYS_ACTOR,
            message: `Deleted the environment-wide ${row.storedType}/${row.name} row over a name `
              + `${row.heldBy.join(', ')} holds (ADR-0048 N.3)`,
            // [#35157] A capability row is the environment's own runtime-created
            // item (its type takes no overlay), removed as one: the override
            // intent reads the managed seal over the package's capability and
            // refuses, as the protocol's door does.
            intent: row.catalogType === 'capability' ? 'runtime-only' : 'override-artifact',
            state: 'active',
            packageId: row.packageId,
          },
        );
        const remaining = await stillStored(engine, row.storedType, row.name, [row.id]);
        outcomes.set(row.id, remaining.has(row.id)
          ? { row, outcome: 'failed', error: 'the delete returned, and the row is still stored' }
          : { row, outcome: 'deleted', door: 'sys-metadata-repository' });
      } catch (error) {
        outcomes.set(row.id, { row, outcome: 'failed', error: messageOf(error) });
      }
    }
  }

  return rows.map((row) => outcomes.get(row.id) ?? { row, outcome: 'failed', error: 'not attempted' });
}
