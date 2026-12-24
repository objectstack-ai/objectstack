// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The position names with more than one definition, for the boot report
 * (`catalog-reference-report.ts`, item 8).
 *
 * A position's name has one definition per environment (ADR-0150 D7): an
 * assignment carries the name alone, so one definition answers for it. The
 * metadata and install doors refuse a second. A database that stores two is
 * reported here at every boot, naming each holder and the permission sets its
 * definition grants, until an administrator keeps one. Reading changes
 * nothing: the definition in force is the one the catalog answers at this boot.
 *
 * Two readings of who holds a name:
 *
 *  - the environment's stored, active rows, by package;
 *  - the packages the registry holds the name under.
 *
 * The first is wider than the save door's
 * (`permissionSetNameCollisionRefusal`, `@objectstack/metadata-protocol`): it
 * always reads the legacy plural `positions` rows too, which the door reads
 * only when the store holds no `position` row. So a name can be reported here
 * whose edit the door admits.
 *
 * Every read failure propagates: an unread store is never "one definition".
 */

import { readLegacyOrganizationRows } from '@objectstack/metadata-core';
import type { SecurityCatalogReader } from '@objectstack/core';

const METADATA_OBJECT = 'sys_metadata';

/** Rows per page of the stored-definition scan. */
const PAGE_SIZE = 500;

/** One definition of a position's name. */
export interface PositionDefinitionHolder {
  /** The package that holds it, or `null` for the environment's own definition. */
  packageId: string | null;
  /** The permission sets this definition grants, or `null` when it could not be read. */
  permissionSets: string[] | null;
}

/** One position name with more than one definition. */
export interface PositionWithSeveralDefinitions {
  position: string;
  /** Every holder: packages by id, the environment last. */
  holders: PositionDefinitionHolder[];
  /** The holder whose definition the catalog serves at this boot, when the catalog answers one of {@link holders}. */
  inForce?: { packageId: string | null };
}

/** The engine members this reads. */
export interface PositionDefinitionsEngine {
  getObject(name: string): unknown;
  find(object: string, options: Record<string, unknown>): Promise<unknown>;
  getDriverForObject?: (object: string) => unknown;
  registry?: unknown;
}

function setsOf(body: unknown): string[] | null {
  if (!body || typeof body !== 'object') return null;
  const sets = (body as { permissionSets?: unknown }).permissionSets;
  if (sets === undefined || sets === null) return [];
  return Array.isArray(sets) ? sets.filter((s): s is string => typeof s === 'string') : null;
}

/** A row's stored body: the column answers JSON text or the parsed value, by driver. */
function bodyOf(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

const packageOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** Packages by id, the environment last. */
function byHolder(a: PositionDefinitionHolder, b: PositionDefinitionHolder): number {
  if (a.packageId === b.packageId) return 0;
  if (a.packageId === null) return 1;
  if (b.packageId === null) return -1;
  return a.packageId < b.packageId ? -1 : 1;
}

/** The environment's stored, active position rows. */
async function storedPositionRows(engine: PositionDefinitionsEngine): Promise<Record<string, unknown>[]> {
  if (!engine.getObject(METADATA_OBJECT)) return [];
  const out: Record<string, unknown>[] = [];
  // The plural spelling is a legacy `type` column value the metadata door still reads.
  for (const type of ['position', 'positions']) {
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const page = await engine.find(METADATA_OBJECT, {
        where: { type, state: 'active' },
        fields: ['id', 'name', 'package_id', 'metadata'],
        orderBy: [{ field: 'id', order: 'asc' }],
        limit: PAGE_SIZE,
        offset,
        context: { isSystem: true },
      });
      const rows = Array.isArray(page) ? (page as Record<string, unknown>[]) : [];
      for (const row of rows) if (row && typeof row === 'object') out.push(row);
      if (rows.length < PAGE_SIZE) break;
    }
  }
  if (out.length === 0) return out;
  // A legacy organization's row defines no environment position (ADR-0131 D6).
  const legacy = await readLegacyOrganizationRows(engine.getDriverForObject?.(METADATA_OBJECT) as never);
  return out.filter((row) => !legacy.has(String(row.id)));
}

/** The packages the registry holds each position name under. */
function packageHeldPositions(registry: unknown): Array<{ name: string; packageIds: string[] }> {
  const read = registry as {
    packageHeldSecurityCatalogNames?: () => Array<{ catalogType: string; name: string; packageIds: string[] }>;
  } | undefined;
  if (typeof read?.packageHeldSecurityCatalogNames !== 'function') return [];
  return read.packageHeldSecurityCatalogNames().filter((held) => held.catalogType === 'position');
}

/** Every position name with more than one definition, by name. Writes nothing. */
export async function findPositionsWithSeveralDefinitions(
  engine: PositionDefinitionsEngine,
  catalog: SecurityCatalogReader,
): Promise<PositionWithSeveralDefinitions[]> {
  const byName = new Map<string, Map<string | null, PositionDefinitionHolder>>();
  const holdersOf = (name: string): Map<string | null, PositionDefinitionHolder> => {
    let holders = byName.get(name);
    if (!holders) byName.set(name, (holders = new Map()));
    return holders;
  };
  for (const row of await storedPositionRows(engine)) {
    if (typeof row.name !== 'string' || row.name === '') continue;
    const packageId = packageOf(row.package_id);
    holdersOf(row.name).set(packageId, { packageId, permissionSets: setsOf(bodyOf(row.metadata)) });
  }
  for (const { name, packageIds } of packageHeldPositions(engine.registry)) {
    const holders = holdersOf(name);
    for (const packageId of packageIds) {
      if (!holders.has(packageId)) holders.set(packageId, { packageId, permissionSets: null });
    }
  }
  const several = [...byName].filter(([, holders]) => holders.size > 1);
  if (several.length === 0) return [];

  const served = await catalog.list('position');
  const out: PositionWithSeveralDefinitions[] = [];
  for (const [position, holders] of several.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    // A definition a package ships in code is read where the catalog lists it.
    for (const entry of served) {
      const holder = entry.name === position ? holders.get(packageOf(entry.packageId)) : undefined;
      if (holder && holder.permissionSets === null) holder.permissionSets = setsOf(entry);
    }
    const answer = await catalog.resolve('position', position);
    const inForce = answer === undefined ? undefined : packageOf(answer.packageId);
    out.push({
      position,
      holders: [...holders.values()].sort(byHolder),
      ...(inForce !== undefined && holders.has(inForce) ? { inForce: { packageId: inForce } } : {}),
    });
  }
  return out;
}

const holderPhrase = (packageId: string | null): string => (packageId === null ? 'the environment' : `package "${packageId}"`);

/** One name's sentence: every holder, what each grants, and which is in force. */
export function describePositionWithSeveralDefinitions(entry: PositionWithSeveralDefinitions): string {
  const holders = entry.holders.map((h) => `${holderPhrase(h.packageId)} (${
    h.permissionSets === null ? 'permission sets not readable'
      : h.permissionSets.length === 0 ? 'grants no permission set'
        : `grants ${h.permissionSets.join(', ')}`
  })`).join(' and ');
  return `"${entry.position}" is defined by ${holders}${
    entry.inForce ? `; in force: ${holderPhrase(entry.inForce.packageId)}` : ''
  }.`;
}
