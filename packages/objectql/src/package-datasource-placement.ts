// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where the objects of a package created at runtime live (`POST /packages`,
 * Studio, a copy), when its manifest names a `defaultDatasource`.
 *
 * A package from code is routed by its manifest alone, from its first start on.
 * One created at runtime was served by the default database whatever it named,
 * so it can hold records there. An object follows the key once it is known that
 * no record of it would be left behind:
 *
 *  - no object of the package has a record in the default database: all follow;
 *  - one has, and the named database holds none of the package's: all stay;
 *  - both hold records: each object goes where its own are. An object with
 *    records in both follows the key, and the log names it;
 *  - the named database cannot be asked now (still connecting, failed, switched
 *    off): an object with records in the default one stays, and the others are
 *    refused as those of a package from code are, until it answers.
 *
 * Nothing is stored: the records are the answer, so once somebody has moved
 * them, the next start follows the key. {@link settlePackageDatasource} asks,
 * at the moments an object can change its place; the routing only looks up
 * ({@link authoredPackageDatasource}), so no read of a record pays for it.
 *
 * `index.ts` re-exports nothing from this module. Other packages reach it
 * through {@link PACKAGE_DATASOURCE_PLACEMENT_SLOT} on the engine.
 */

import { isMissingTableError } from '@objectstack/metadata/errors';
import type { InstalledPackage } from '@objectstack/spec/kernel';
import { StorageNameMapping } from '@objectstack/spec/system';
import type { ObjectQL } from './engine.js';
import { isFederatedObject } from './federated-object.js';
import { packageDefaultRefuses } from './package-default-datasource.js';
import type { SchemaRegistry } from './registry.js';

/** The engine member that holds a {@link PackageDatasourcePlacement}. */
export const PACKAGE_DATASOURCE_PLACEMENT_SLOT = Symbol.for('objectstack.objectql.packageDatasourcePlacement');

/** What the install door and the datasource layer ask of the engine. */
export interface PackageDatasourcePlacement {
  /**
   * Decide where the objects of one package, or of every package, live. A newly
   * placed object gets its table unless `sync` is false, where the caller syncs.
   */
  settle(packageId?: string, options?: { sync?: boolean }): Promise<void>;
  /**
   * The `defaultDatasource` an install over `manifest.id` must keep, because
   * records of the package are there (or it cannot be asked) and `manifest`
   * names another place. `undefined`: nothing to keep.
   */
  held(manifest: { id: string; defaultDatasource?: unknown }): Promise<string | undefined>;
}

/** The engine as this module reads it: two of the members are not public on the class. */
type PlacementEngine = Pick<
  ObjectQL,
  'getDefaultDriverName' | 'getDriverByName' | 'listUnavailableDatasources' | 'syncObjectSchema'
> & {
  readonly logger: ObjectQL['logger'];
  readonly manifests: ObjectQL['manifests'];
  resolveDatasourceBinding(object: string): { via: string } | undefined;
};

/** What is known of one package, for the datasource it names. */
interface Placement {
  readonly datasource: string;
  /** Objects that follow the key for good. */
  readonly placed: Set<string>;
  /** Objects without a record in the default database, while the named one cannot be asked. */
  readonly waiting: Set<string>;
  /** Objects whose records keep them in the default database. */
  readonly stays: Set<string>;
  /** What an install asked for instead of `datasource` and did not get (`''`: no key). */
  refusedChange?: string;
  said?: string;
}

interface Held {
  readonly engine: PlacementEngine;
  readonly packages: Map<string, Placement>;
  /** One question at a time, so two saves never judge one package from two states. */
  asking: Promise<void>;
}

/** By registry: what the routing and the object sync are handed of an engine. */
const HELD = new WeakMap<SchemaRegistry, Held>();

/** A name that means "the default database" routes nothing. */
function namedDatasource(manifest: unknown): string | undefined {
  const name = (manifest as { defaultDatasource?: unknown } | null | undefined)?.defaultDatasource;
  return typeof name === 'string' && name !== '' && name !== 'default' ? name : undefined;
}

/** Called once by the engine's constructor. */
export function installPackageDatasourcePlacement(engine: ObjectQL, registry: SchemaRegistry): void {
  HELD.set(registry, { engine: engine as unknown as PlacementEngine, packages: new Map(), asking: Promise.resolve() });
  registry.onPackageUninstalled((packageId) => { HELD.get(registry)?.packages.delete(packageId); });
  const placement: PackageDatasourcePlacement = {
    settle: (packageId, options) => settlePackageDatasource(registry, packageId, options),
    held: (manifest) => heldDatasource(registry, manifest),
  };
  (engine as unknown as Record<symbol, unknown>)[PACKAGE_DATASOURCE_PLACEMENT_SLOT] = placement;
}

/** The `defaultDatasource` that places `object` of the runtime package `packageId`, for the routing. */
export function authoredPackageDatasource(registry: SchemaRegistry, packageId: string, object: string): string | undefined {
  const placement = HELD.get(registry)?.packages.get(packageId);
  if (!placement || !(placement.placed.has(object) || placement.waiting.has(object))) return undefined;
  // An install that names another one is judged again before anything follows it.
  return namedDatasource(registry.getPackage(packageId)?.manifest) === placement.datasource ? placement.datasource : undefined;
}

/** Does the log already say why this package's objects are in the default database? */
export function staysForItsRecords(registry: unknown, packageId: string): boolean {
  return (HELD.get(registry as SchemaRegistry)?.packages.get(packageId)?.stays.size ?? 0) > 0;
}

/** Is there a record of `object` in this database, whichever organization it is of? A table that is not there holds none. */
async function holdsRecords(
  driver: NonNullable<ReturnType<ObjectQL['getDriverByName']>> & { listPhysicalColumns?(table: string): Promise<string[]> },
  object: { name: string },
): Promise<boolean> {
  const table = StorageNameMapping.resolveTableName(object);
  try {
    // The catalog first, where the driver reads it: a read of a table that is not there is a warning in the log.
    if ((await driver.listPhysicalColumns?.(table))?.length === 0) return false;
    const rows = await driver.find(table, { fields: ['id'], limit: 1 }, { bypassTenantAudit: true });
    return rows.length > 0;
  } catch (error) {
    if (isMissingTableError(error, table)) return false;
    throw error;
  }
}

/** The objects of the package that nothing but its default places: no datasource of their own, no mapping rule, no platform log. */
function objectsByDefault(held: Held, registry: SchemaRegistry, packageId: string): Array<{ name: string }> {
  return registry.getAllStorageObjects().filter((object) =>
    registry.getObjectOwner(object.name)?.packageId === packageId
    && !isFederatedObject(object)
    && ['package', 'default', undefined].includes(held.engine.resolveDatasourceBinding(object.name)?.via));
}

/** See {@link PackageDatasourcePlacement.settle}. `except`: the object whose own sync asks, which makes its table next. */
export async function settlePackageDatasource(
  registry: SchemaRegistry,
  packageId?: string,
  { sync = true, except }: { sync?: boolean; except?: string } = {},
): Promise<void> {
  const held = HELD.get(registry);
  if (!held) return;
  const ids = packageId === undefined
    ? registry.getAllPackages().map(({ manifest }) => manifest?.id).filter((id): id is string => typeof id === 'string')
    : [packageId];
  for (const id of ids) {
    if (held.engine.manifests.has(id)) continue;
    if (!namedDatasource(registry.getPackage(id)?.manifest)) { held.packages.delete(id); continue; }
    let moved: string[] = [];
    const turn = held.asking.then(async () => { moved = await settleOne(held, registry, id); });
    held.asking = turn.catch(() => undefined);
    try {
      await turn;
    } catch (error) {
      held.engine.logger.warn(
        `Where the records of package '${id}' are could not be read, so its objects stay where they are served now. `
          + 'It is asked again at the next start, and when its datasource connects.',
        { package: id, error: error instanceof Error ? error.message : String(error) },
      );
      continue;
    }
    if (!sync) continue;
    for (const object of moved) {
      if (object === except) continue;
      try {
        await held.engine.syncObjectSchema(object);
      } catch (error) {
        held.engine.logger.error(
          `The table of object '${object}' was NOT created in its package's default datasource: the object is served, and its `
            + 'records cannot be saved. Fix the driver error below and restart, or save the object again.',
          error instanceof Error ? error : new Error(String(error)),
          { object, package: id },
        );
      }
    }
  }
}

/** Judge one package; answers the objects that now follow its key and have a driver there. */
async function settleOne(held: Held, registry: SchemaRegistry, id: string): Promise<string[]> {
  const { engine } = held;
  const row = registry.getPackage(id);
  const datasource = namedDatasource(row?.manifest);
  if (!row || !datasource) return [];
  let placement = held.packages.get(id);
  if (placement?.datasource !== datasource) {
    placement = { datasource, placed: new Set(), waiting: new Set(), stays: new Set() };
    held.packages.set(id, placement);
  }
  const { placed, waiting, stays } = placement;
  const own = engine.getDriverByName(datasource);
  const defaultName = engine.getDefaultDriverName();
  const main = defaultName === undefined ? undefined : engine.getDriverByName(defaultName);
  // Nothing serves the name and nothing is about to: the default database serves the package, as it does one from code.
  if (!own && !packageDefaultRefuses(engine, datasource, row.manifest)) {
    waiting.clear();
    stays.clear();
    delete (row as PackageRow).defaultDatasourceNotFollowed;
    return [];
  }

  const objects = objectsByDefault(held, registry, id);
  const open = objects.filter(({ name }) => !placed.has(name));
  const left: string[] = [];
  const both: string[] = [];
  for (const object of main && main !== own ? open : []) {
    if (await holdsRecords(main!, object)) left.push(object.name);
  }
  let whole = false;
  if (own && left.length > 0) {
    const there = new Set<string>();
    for (const object of objects) if (await holdsRecords(own, object)) there.add(object.name);
    whole = there.size === 0 && placed.size === 0;
    both.push(...left.filter((name) => there.has(name)));
  }

  const moved: string[] = [];
  stays.clear();
  waiting.clear();
  for (const { name } of open) {
    if (whole || (left.includes(name) && !both.includes(name))) stays.add(name);
    else if (own || left.length === 0) { placed.add(name); moved.push(name); }
    else waiting.add(name);
  }
  state(engine, row, id, placement, both);
  return own ? moved : [];
}

/** The package's record, with the field `state` keeps on it. */
type PackageRow = Pick<InstalledPackage, 'defaultDatasourceNotFollowed'>;

/** How many object names one sentence spells out before it counts the rest. */
const OBJECTS_NAMED = 5;
const named = (objects: readonly string[]): string =>
  objects.slice(0, OBJECTS_NAMED).join(', ') + (objects.length > OBJECTS_NAMED ? `, and ${objects.length - OBJECTS_NAMED} more` : '');

/** Put what is not followed on the package's record, which the package doors serve, and say it once in the log. */
function state(engine: PlacementEngine, row: object, id: string, placement: Placement, both: readonly string[]): void {
  const { datasource, stays, refusedChange } = placement;
  const objects = [...stays].sort();
  const message = objects.length > 0
    ? `The records of ${named(objects)} are in the default database, so they stay there and '${datasource}' is not used for them. `
      + `Move the records to '${datasource}' and restart to change that.`
    : refusedChange !== undefined
      ? `The package keeps '${datasource}' as its default datasource, because its records are there. To change it, move the `
        + 'records first, then install the package again.'
      : undefined;
  const target = row as PackageRow;
  if (message === undefined) delete target.defaultDatasourceNotFollowed;
  else target.defaultDatasourceNotFollowed = { datasource: objects.length > 0 ? datasource : refusedChange!, objects, message };

  const line = [
    ...(message === undefined ? [] : [message]),
    ...(both.length > 0
      ? [`Records of ${named(both)} are in the default database too. The app shows those in '${datasource}' alone: remove the others when they are not needed.`]
      : []),
  ].join(' ');
  if (line === '' || line === placement.said) return;
  placement.said = line;
  engine.logger.warn(`Package '${id}' names '${datasource}' as its default datasource. ${line}`);
}

/** See {@link PackageDatasourcePlacement.held}. */
async function heldDatasource(
  registry: SchemaRegistry,
  manifest: { id: string; defaultDatasource?: unknown },
): Promise<string | undefined> {
  const held = HELD.get(registry);
  const placement = held?.packages.get(manifest.id);
  if (!held || !placement || held.engine.manifests.has(manifest.id)) return undefined;
  const asked = namedDatasource(manifest);
  if (asked === placement.datasource) { delete placement.refusedChange; return undefined; }
  const own = held.engine.getDriverByName(placement.datasource);
  const there = registry.getAllStorageObjects().filter(({ name }) => placement.placed.has(name) || placement.waiting.has(name));
  let keep = there.length > 0 && !own;
  for (const object of own ? there : []) {
    if (keep) break;
    keep = await holdsRecords(own!, object).catch(() => true);
  }
  if (!keep) return undefined;
  placement.refusedChange = asked ?? '';
  return placement.datasource;
}
