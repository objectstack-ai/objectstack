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
 * Until the question has an answer, the object is refused with `503`, whether or
 * not the named database serves. ⛔ It is never served from either database on a
 * guess: a read would list nothing where there are records, and a write would
 * put a record where nobody looks for it. While the question has no answer, a
 * request asks again, at most once in {@link ASK_AGAIN_AFTER_MS}, so a failed
 * read does not last until a restart. So does a request that is served: an
 * object that stays for its records can have some in the named database too, and
 * where every object stays, no request is refused that could ask ([#48309]).
 *
 * Nothing is stored: the records are the answer, so once somebody has moved
 * them, the next start follows the key. {@link settlePackageDatasource} asks,
 * at the moments an object can change its place; the routing only looks up
 * ({@link authoredPackageRoute}), so no read of a record pays for it.
 *
 * `index.ts` re-exports nothing from this module. Other packages reach it
 * through {@link PACKAGE_DATASOURCE_PLACEMENT_SLOT} on the engine.
 */

import { isMissingTableError } from '@objectstack/metadata/errors';
import type { InstalledPackage } from '@objectstack/spec/kernel';
import { StorageNameMapping } from '@objectstack/spec/system';
import type { ObjectQL } from './engine.js';
import { DATASOURCE_UNAVAILABLE_CODE } from './driver-connect-errors.js';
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
  /**
   * What the package's `defaultDatasource` is not followed for, if anything. It
   * is not on the package's record: the `/packages` doors ask for it, and
   * answer it to a deployment administrator.
   */
  notFollowed(packageId: string): DefaultDatasourceNotFollowed | undefined;
}

/** The field the package doors answer. */
type DefaultDatasourceNotFollowed = NonNullable<InstalledPackage['defaultDatasourceNotFollowed']>;

/** How long a request waits before it asks again where the records are. */
const ASK_AGAIN_AFTER_MS = 5_000;

/** A request for an object whose records' place is not known yet. Same code and status as a datasource that is down. */
class RecordsPlaceUnknownError extends Error {
  readonly code = DATASOURCE_UNAVAILABLE_CODE;
  readonly status = 503;

  constructor(readonly objectName: string) {
    super(
      `[ObjectQL] Object '${objectName}' cannot be served right now: the server could not read yet which datasource it is `
        + 'in. Nothing was read or written. Retry in a few seconds; the server log has the cause.',
    );
    this.name = 'RecordsPlaceUnknownError';
  }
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
  /** Objects in none of the three sets that something asked for: their table may be owed since. */
  readonly refused: Set<string>;
  /** When a request may ask the question again; unset while none was refused and no reading failed. */
  askAgainAt?: number;
  /** The log has said that the question failed, and it has not been answered since. */
  failureSaid?: boolean;
  notFollowed?: DefaultDatasourceNotFollowed;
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
    notFollowed: (packageId) => HELD.get(registry)?.packages.get(packageId)?.notFollowed,
  };
  (engine as unknown as Record<symbol, unknown>)[PACKAGE_DATASOURCE_PLACEMENT_SLOT] = placement;
}

/** What is known of the package for `datasource`; started afresh when its manifest names another one. */
function placementOf(held: Held, packageId: string, datasource: string): Placement {
  const known = held.packages.get(packageId);
  if (known?.datasource === datasource) return known;
  const fresh: Placement = { datasource, placed: new Set(), waiting: new Set(), stays: new Set(), refused: new Set() };
  held.packages.set(packageId, fresh);
  return fresh;
}

/**
 * Where the default of the runtime package `packageId` routes `object`, for the
 * routing; `undefined`: to the default database. With `refusal`, where its
 * records are is not known: whoever would serve it throws what that answers.
 */
export function authoredPackageRoute(
  registry: SchemaRegistry,
  packageId: string,
  object: { name: string },
): { datasource: string; refusal?: () => Error } | undefined {
  const held = HELD.get(registry);
  const datasource = namedDatasource(registry.getPackage(packageId)?.manifest);
  if (!held || !datasource) return undefined;
  const known = held.packages.get(packageId);
  // An install that names another one is judged again before anything follows it.
  if (known?.datasource === datasource) {
    if (known.stays.has(object.name)) {
      askAgainWhenDue(registry, packageId, known);
      return undefined;
    }
    if (known.placed.has(object.name) || known.waiting.has(object.name)) return { datasource };
  }
  // Nobody asks about an external object, whose records are the remote's.
  if (isFederatedObject(object)) return undefined;
  return { datasource, refusal: () => refuseUnknownPlace(held, registry, packageId, datasource, object.name) };
}

/** The refusal of a request for `object`, which asks again when the last question is long enough ago. */
function refuseUnknownPlace(held: Held, registry: SchemaRegistry, packageId: string, datasource: string, object: string): Error {
  const placement = placementOf(held, packageId, datasource);
  placement.refused.add(object);
  askAgainWhenDue(registry, packageId, placement);
  // The first one waits too: a start asks by itself once every object is registered.
  placement.askAgainAt ??= Date.now() + ASK_AGAIN_AFTER_MS;
  return new RecordsPlaceUnknownError(object);
}

/** Asks where the records are, beside the request that calls it, when the last question is open and long enough ago. */
function askAgainWhenDue(registry: SchemaRegistry, packageId: string, placement: Placement): void {
  if (placement.askAgainAt === undefined || Date.now() < placement.askAgainAt) return;
  // Not again while this one is under way.
  placement.askAgainAt = Infinity;
  void settlePackageDatasource(registry, packageId);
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
    let owed: string[] = [];
    const turn = held.asking.then(async () => { owed = await settleOne(held, registry, id, sync); });
    held.asking = turn.catch(() => undefined);
    try {
      await turn;
    } catch (error) {
      const placement = held.packages.get(id);
      if (!placement) continue;
      placement.askAgainAt = Date.now() + ASK_AGAIN_AFTER_MS;
      // Asked again every few seconds while requests come in: one line until it is answered.
      if (placement.failureSaid) continue;
      placement.failureSaid = true;
      held.engine.logger.warn(
        `Where the records of package '${id}' are could not be read. Its objects whose place is not known are refused `
          + 'with 503 until it is, so that nothing is written to the wrong database. A later request asks again.',
        { package: id, error: error instanceof Error ? error.message : String(error) },
      );
      continue;
    }
    for (const object of owed) {
      if (object === except) continue;
      try {
        await held.engine.syncObjectSchema(object);
      } catch (error) {
        held.engine.logger.error(
          `The table of object '${object}' was NOT created in the datasource it is served from: the object is served, and its `
            + 'records cannot be saved. Fix the driver error below and restart, or save the object again.',
          error instanceof Error ? error : new Error(String(error)),
          { object, package: id },
        );
      }
    }
  }
}

/**
 * Judge one package; answers the objects whose table is owed now: those that
 * follow its key from here on and have a driver there (unless `syncMoved` is
 * false), and those of the default database that were refused until now.
 * Rejects when the question could not be answered for every object.
 */
async function settleOne(held: Held, registry: SchemaRegistry, id: string, syncMoved: boolean): Promise<string[]> {
  const { engine } = held;
  const row = registry.getPackage(id);
  const datasource = namedDatasource(row?.manifest);
  if (!row || !datasource) return [];
  const placement = placementOf(held, id, datasource);
  const { placed, waiting, stays, refused } = placement;
  const answered = (): string[] => {
    const owed = [...refused].filter((name) => !placed.has(name) && !waiting.has(name));
    refused.clear();
    delete placement.askAgainAt;
    delete placement.failureSaid;
    return owed;
  };
  const own = engine.getDriverByName(datasource);
  const defaultName = engine.getDefaultDriverName();
  const main = defaultName === undefined ? undefined : engine.getDriverByName(defaultName);
  // Nothing serves the name and nothing is about to: the default database serves the package, as it does one from code.
  if (!own && !packageDefaultRefuses(engine, datasource, row.manifest)) {
    waiting.clear();
    stays.clear();
    delete placement.notFollowed;
    return answered();
  }

  const objects = objectsByDefault(held, registry, id);
  const open = objects.filter(({ name }) => !placed.has(name));
  const left: string[] = [];
  const both: string[] = [];
  for (const object of main && main !== own ? open : []) {
    if (await holdsRecords(main!, object)) left.push(object.name);
  }
  let whole = false;
  let unread: { error: unknown } | undefined;
  if (own && left.length > 0) {
    try {
      const there = new Set<string>();
      for (const object of objects) if (await holdsRecords(own, object)) there.add(object.name);
      whole = there.size === 0 && placed.size === 0;
      both.push(...left.filter((name) => there.has(name)));
    } catch (error) {
      // Connected, and it cannot be asked: the objects with records in the default database are served there, as
      // while it is down, and the others stay unknown.
      unread = { error };
    }
  }

  const moved: string[] = [];
  stays.clear();
  waiting.clear();
  for (const { name } of open) {
    if (whole || (left.includes(name) && !both.includes(name))) stays.add(name);
    else if (unread) continue;
    else if (own || left.length === 0) { placed.add(name); moved.push(name); }
    else waiting.add(name);
  }
  state(engine, id, placement, both);
  if (unread) throw unread.error;
  const owed = answered();
  return own && syncMoved ? [...moved, ...owed] : owed;
}

/** How many object names one sentence spells out before it counts the rest. */
const OBJECTS_NAMED = 5;
const named = (objects: readonly string[]): string =>
  objects.slice(0, OBJECTS_NAMED).join(', ') + (objects.length > OBJECTS_NAMED ? `, and ${objects.length - OBJECTS_NAMED} more` : '');

/** Keep what is not followed, for the package doors, and say it once in the log. */
function state(engine: PlacementEngine, id: string, placement: Placement, both: readonly string[]): void {
  const { datasource, stays, refusedChange } = placement;
  const objects = [...stays].sort();
  const message = objects.length > 0
    ? `The records of ${named(objects)} are in the default database, so they stay there and '${datasource}' is not used for them. `
      + `To change that, stop every server process, move the records to '${datasource}', remove them from the default `
      + 'database, and start again.'
    : refusedChange !== undefined
      ? `The package keeps '${datasource}' as its default datasource, because its records are there. To change it, move the `
        + 'records first, then install the package again.'
      : undefined;
  if (message === undefined) delete placement.notFollowed;
  else placement.notFollowed = { datasource: objects.length > 0 ? datasource : refusedChange!, objects, message };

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
  // An object whose place is not known may have its records there as well.
  const routed = own !== undefined || packageDefaultRefuses(held.engine, placement.datasource, registry.getPackage(manifest.id)?.manifest);
  const there = objectsByDefault(held, registry, manifest.id).filter(({ name }) =>
    placement.placed.has(name) || placement.waiting.has(name) || (routed && !placement.stays.has(name)));
  let keep = there.length > 0 && !own;
  for (const object of own ? there : []) {
    if (keep) break;
    keep = await holdsRecords(own!, object).catch(() => true);
  }
  if (!keep) return undefined;
  placement.refusedChange = asked ?? '';
  return placement.datasource;
}
