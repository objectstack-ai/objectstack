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
 * so it lists what the cold boot would refuse (but for the corner below), and
 * it holds no second reading of "who holds a name" nor of "which row the boot
 * refuses". One corner, measured (#42026 contract review N4): a permission set
 * bound to a holder's customization pair is judged by its base in either
 * registration order; the boot, where two namespaces' packages ship the name
 * and the base registered second, does not refuse that row, and the step
 * still lists it.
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
 * ## The deletion: the engine's audited write path, wherever its door addresses the row
 *
 * A row stored under the canonical type goes through the metadata protocol's
 * own delete, `deleteMetaItem` (the door `DELETE /api/v1/meta/:type/:name`):
 * one transaction that removes the row and appends a `sys_metadata_history`
 * tombstone, a `sys_metadata_audit` row, the mutation projector and the watch
 * event, the engine's audited write path the ruling chose (record
 * 6074838935). A row bound to a package names that package (`?package=`), and
 * goes first. Which row went is read back by id rather than assumed.
 *
 * [#42026, #41357] A row bound to no package has no address of its own at
 * that door: a delete naming no package addresses what the door's
 * package-less write address reads (`packagelessAddress`, metadata-protocol),
 * which is the unbound row only while no row of the name is bound to a
 * package. So, once the bound rows above are done, the stored rows of the
 * name are READ AGAIN, as that address reads them: every active row of the
 * canonical type and name, a legacy organization's left out, bound to any
 * package, enabled or disabled. A draft, a row stored under a legacy plural
 * and a legacy organization's row are not counted, since that address does
 * not read them.
 *
 *  - No bound row is stored: the delete naming no package addresses this row,
 *    and the row goes through the door, audited, as any other.
 *  - A bound row is still stored (another namespace's package's own set,
 *    which the step never lists, or a listed one whose delete failed): that
 *    delete would address the bound row, or be refused, never this one. It
 *    is NEVER sent. The row goes through the repository beneath the door,
 *    addressed by its stored spelling, its name and `package_id` NULL, as the
 *    `os migrate packageless-overlays` ceremony removes the unbound row it
 *    moves (step 4): the same transaction and history tombstone, without the
 *    audit row, and its outcome carries the reason (`reason`, naming the
 *    packages whose rows are stored).
 *
 * Any refusal of the door is the row's `failed` outcome (a name only
 * disabled packages hold, a permission refusal, any failure), never a
 * repository delete.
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
      /**
       * [#42026, #41357] Set when a row bound to no package went to the
       * repository because a row of its name bound to a package was still
       * stored, so the door's delete naming no package would not address it
       * (module header): why, naming those packages.
       */
      readonly reason?: string;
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
 * [#42026, #41357] The packages a row of `row`'s name is still bound to, read
 * now, as the door's package-less write address reads them (module header):
 * every active row of the canonical type and name, a legacy organization's
 * left out, whose `package_id` names a package, enabled or disabled. Sorted.
 */
async function boundRowPackages(
  engine: EngineLike,
  row: SecurityCatalogOverlayRow,
  legacy: ReadonlyMap<string, string>,
): Promise<string[]> {
  const rows = await engine.find(
    'sys_metadata',
    { where: { type: row.catalogType, name: row.name, state: 'active' } },
    SYSTEM,
  );
  const bound = new Set<string>();
  for (const stored of rows) {
    if (legacy.has(String(stored.id))) continue;
    if (typeof stored.package_id === 'string' && stored.package_id !== '') bound.add(stored.package_id);
  }
  return [...bound].sort();
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Delete `rows` (module header, "The deletion"), one outcome per row, in the
 * order given: through the engine's audited write path, the protocol's
 * delete, but for the spellings it cannot take and an unbound row of a name
 * a package-bound row is still stored under, which go through the repository
 * beneath it without an audit row. Never throws for a row: any refusal is
 * that row's `failed` outcome, and the next row is still tried.
 *
 * @param driver the stack's SQL driver, through which a legacy organization's
 *   rows are told apart on a database not yet migrated (as the listing).
 */
export async function deleteSecurityCatalogOverlayRows(
  kernel: { getService(name: string): unknown },
  rows: readonly SecurityCatalogOverlayRow[],
  driver?: unknown,
): Promise<SecurityCatalogOverlayOutcome[]> {
  const engine = engineOf(kernel);
  const protocol = kernel.getService('protocol') as {
    deleteMetaItem?: (request: Record<string, unknown>) => Promise<{ success?: boolean; reset?: boolean; message?: string }>;
  } | undefined;
  const outcomes = new Map<string, SecurityCatalogOverlayOutcome>();

  let repository: { delete(ref: unknown, options: Record<string, unknown>): Promise<unknown> } | undefined;
  /** The repository beneath the door, addressed by the row's own spelling and binding. */
  const deleteBeneath = async (row: SecurityCatalogOverlayRow, reason?: string): Promise<void> => {
    try {
      if (repository === undefined) {
        const { SysMetadataRepository } = await import('@objectstack/metadata-protocol');
        repository = new SysMetadataRepository({ engine: engine as never, orgLabel: 'env' }) as never;
      }
      await repository!.delete(
        { type: row.storedType, name: row.name, org: 'env' },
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
        : { row, outcome: 'deleted', door: 'sys-metadata-repository', ...(reason !== undefined ? { reason } : {}) });
    } catch (error) {
      outcomes.set(row.id, { row, outcome: 'failed', error: messageOf(error) });
    }
  };

  // The protocol's door, one call per row of a spelling it takes: first every
  // row bound to a package, naming that package; then every row bound to
  // none. [#42026, #41357] Before an unbound row's delete naming no package,
  // the rows of its name are read again: while one bound to a package is
  // stored, that delete would not address this row, so it is never sent and
  // the row goes to the repository (module header).
  const doorRows = rows.filter(doorSpelling);
  let legacy: ReadonlyMap<string, string> | undefined;
  for (const row of [...doorRows.filter((r) => r.packageId !== null), ...doorRows.filter((r) => r.packageId === null)]) {
    if (typeof protocol?.deleteMetaItem !== 'function') {
      outcomes.set(row.id, { row, outcome: 'failed', error: 'No metadata protocol on this stack, so the row cannot be deleted through it.' });
      continue;
    }
    if (row.packageId === null) {
      let bound: string[];
      try {
        if (legacy === undefined) {
          const { readLegacyOrganizationRows } = await import('@objectstack/metadata-core');
          legacy = await readLegacyOrganizationRows(engine.getDriverForObject?.('sys_metadata') ?? driver);
        }
        bound = await boundRowPackages(engine, row, legacy);
      } catch (error) {
        // A read that did not happen is never "no bound row": nothing is sent.
        outcomes.set(row.id, { row, outcome: 'failed', error: messageOf(error) });
        continue;
      }
      if (bound.length > 0) {
        await deleteBeneath(row, `a row of ${row.catalogType} '${row.name}' bound to ${bound.join(', ')} is still stored, `
          + 'so a delete naming no package would address that row, not this copy');
        continue;
      }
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
    outcomes.set(row.id, remaining.has(row.id)
      ? { row, outcome: 'failed', error: refusal ?? 'the delete reported success, and the row is still stored' }
      : { row, outcome: 'deleted', door: 'protocol.deleteMetaItem' });
  }

  // The repository beneath that door, row by row, for the spellings it cannot
  // take: a legacy plural spelling and a capability.
  for (const row of rows) {
    if (!doorSpelling(row)) await deleteBeneath(row);
  }

  return rows.map((row) => outcomes.get(row.id) ?? { row, outcome: 'failed', error: 'not attempted' });
}
