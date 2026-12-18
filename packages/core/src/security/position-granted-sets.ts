// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0168 D3.2] THE ONE answer to "which permission sets does this position
 * distribute" — the app's declared sets with the customer's difference
 * (`position_extension`) composed beside them, each set with the scope it is
 * read in.
 *
 * ## The composition
 *
 * A position an app package declares names its sets in `permissionSets`; a
 * customer adjusts that list through ONE `position_extension` item of the
 * app's paired `.custom` package, filed under the position's name (ADR-0168
 * D3). The effective list is:
 *
 *  1. the app's declared sets less `removeSets`, in the app's order, each read
 *     in the scope the app's own sets have always been read in — from the
 *     package that declared the position (ADR-0150 D7), handed to the catalog
 *     as `{ position }`;
 *  2. then `addSets`, each read in its own scope: with `package`, exactly that
 *     package's set and nothing else (`{ packageId, holderOnly }`, so an
 *     uninstalled package's set grants nothing and is never re-read as another
 *     holder's); without, the environment's reference, a caller with no
 *     package (`{ callerPackageId: null }`).
 *
 * A `removeSets` name the app no longer declares is ignored. An `addSets`
 * entry naming a set the app now declares (a later version added it) is listed
 * once, in the app's place — whatever package the entry names, since a
 * position names each set once. A set the app adds later arrives on its own: the
 * stored row is never rewritten (D4 decision 2).
 *
 * ## The constraint it exists to keep (difference D, risk R6)
 *
 * ⛔ No new position definition object. The catalog decides the scope an app's
 * set name resolves from by asking whether the entry IS the package's own
 * shipped object (`security-catalog.ts`, `referenceCaller`, the
 * `getArtifactItem(...) !== position.definition` identity compare): a
 * composed copy would flip every app set to the environment's reference, and
 * the app's own set would stop resolving wherever a namesake exists. So the
 * catalog entry's `definition` stays the app's object, and the adjustment
 * rides beside it, read by {@link SecurityCatalogReader.positionAdjustment}.
 *
 * ## Who writes, and what is not a difference (ADR-0168 D3, D4.7)
 *
 *  - Only the pair of the position's package counts. A row another package
 *    wrote is not the customer's difference: it is skipped here, and the boot
 *    reference report names it.
 *  - A position no difference may target is never adjusted: the audience
 *    anchors, the built-in identity positions, an environment-authored
 *    position (the customer edits it directly) and a platform package's
 *    position (namespace `sys`, ADR-0168 D5 row 2). A row aimed at one is
 *    skipped and named, and closes nothing.
 *  - The pair's own row that does not parse as `PositionExtensionSchema` is
 *    UNREADABLE (D4.7): the position distributes no set, the app's own
 *    included — never the app's default, which could widen. Who holds the
 *    position is unchanged.
 *
 * ## Readers
 *
 * Every reader of a position's sets for authorization asks
 * {@link positionGrantedSets}: the resolver (`resolve-authz-context.ts`), a
 * position's grants in force, a set's reach, explain, the position access
 * description, the delegated-administration gate and the boot reference
 * report. The architecture test
 * `plugin-security/src/position-granted-sets-sole-reader.arch.test.ts` holds
 * the rule that nothing outside the catalog reads `permissionSets` off a
 * position for authorization.
 */

import {
  AUDIENCE_ANCHOR_POSITIONS,
  BUILTIN_IDENTITY_NAMES,
  PositionExtensionSchema,
} from '@objectstack/spec/identity';
import { customizationPackageId } from '@objectstack/spec/kernel';
import { KERNEL_NAMESPACE } from '@objectstack/metadata-core';
import { AuthzStoreUnavailableError } from './authz-store-unavailable.js';
import type {
  SecurityCatalogEntry,
  SecurityCatalogReader,
  SecurityCatalogReferenceScope,
  SecurityCatalogRegistry,
} from './security-catalog.js';

/** The metadata type of a position extension (ADR-0168 D3.2). */
export const POSITION_EXTENSION_TYPE = 'position_extension' as const;

/** The `_packageId` a row rehydrated from `sys_metadata` with no package carries: not a package. */
const OVERLAY_PROVENANCE_SENTINEL = 'sys_metadata';

/** One set a position extension adds, as written. */
export interface PositionAddedSet {
  readonly name: string;
  readonly package?: string;
}

/**
 * The difference stored for one position, as {@link readPositionAdjustment}
 * reads it:
 *
 *  - `none` — no row of the pair (or a position no difference may target);
 *  - `adjusted` — the pair's row, parsed;
 *  - `unreadable` — the pair's row does not parse (ADR-0168 D4.7).
 *
 * `skipped` lists every row of the name that is not the pair's difference —
 * another package's, or one aimed at a position no difference may target —
 * for the boot report to name. It never changes the answer.
 */
export type PositionAdjustmentRead =
  | { readonly status: 'none'; readonly skipped: readonly PositionAdjustmentSkip[] }
  | {
      readonly status: 'adjusted';
      readonly packageId: string;
      readonly addSets: readonly PositionAddedSet[];
      readonly removeSets: readonly string[];
      readonly basedOn?: string;
      readonly skipped: readonly PositionAdjustmentSkip[];
    }
  | { readonly status: 'unreadable'; readonly packageId: string; readonly reason: string; readonly skipped: readonly PositionAdjustmentSkip[] };

/** A `position_extension` row of a position's name that is not the customer's difference. */
export interface PositionAdjustmentSkip {
  /** The package that wrote the row; `null` for a row bound to none. */
  readonly packageId: string | null;
  readonly reason: 'not-the-pair' | 'untargetable-position';
}

/** One set a position distributes, with the scope the catalog reads it in. */
export interface PositionGrantedSet {
  readonly name: string;
  /** The scope to hand `SecurityCatalogReader.resolve('permission', name, scope)`. */
  readonly scope: SecurityCatalogReferenceScope;
  /** `app`: the app's declared set; `added`: the customer's `addSets` entry. */
  readonly origin: 'app' | 'added';
  /** For an added set, the package written on it, when one was. */
  readonly package?: string;
}

/** {@link positionGrantedSets}' whole answer. */
export interface PositionGrantedSets {
  /** The effective sets, in order: the app's kept sets, then the added ones. */
  readonly sets: readonly PositionGrantedSet[];
  /** The app's own list, as the position's definition declares it. */
  readonly declared: readonly string[];
  /** Whether the customer's difference applies, and in which state. */
  readonly adjustment: 'none' | 'adjusted' | 'unreadable';
  /** The added sets as written (empty unless adjusted). */
  readonly added: readonly PositionAddedSet[];
  /** The app's sets the difference removes that the app still declares (empty unless adjusted). */
  readonly removed: readonly string[];
  /** The pair whose row was read (adjusted or unreadable). */
  readonly adjustmentPackageId?: string;
  /** Rows of the name that are not the difference (the boot report names them). */
  readonly skipped: readonly PositionAdjustmentSkip[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const ownerOf = (definition: Readonly<Record<string, unknown>>): string | undefined => {
  const owner = definition._packageId;
  return typeof owner === 'string' && owner !== '' && owner !== OVERLAY_PROVENANCE_SENTINEL ? owner : undefined;
};

/** The names a position's definition declares in `permissionSets`, in order. */
export function declaredPositionSetNames(definition: Readonly<Record<string, unknown>> | undefined): string[] {
  const value = definition?.permissionSets;
  if (!Array.isArray(value)) return [];
  return value.filter((n): n is string => typeof n === 'string' && n !== '');
}

/**
 * The package whose pair may adjust `position`, or `undefined` when no
 * difference may target it (module doc): the audience anchors and built-in
 * identity positions, a position with no package (the environment's own), and
 * a platform package's position (namespace `sys`).
 */
export function adjustablePositionOwner(
  registry: Partial<{ getPackage(id: string): { manifest?: unknown } | undefined }> | undefined,
  position: Pick<SecurityCatalogEntry, 'name' | 'packageId'>,
): string | undefined {
  if ((AUDIENCE_ANCHOR_POSITIONS as readonly string[]).includes(position.name)) return undefined;
  if ((BUILTIN_IDENTITY_NAMES as readonly string[]).includes(position.name)) return undefined;
  const owner = position.packageId;
  if (typeof owner !== 'string' || owner === '' || owner === OVERLAY_PROVENANCE_SENTINEL) return undefined;
  let namespace: unknown;
  try {
    namespace = (registry?.getPackage?.(owner)?.manifest as { namespace?: unknown } | undefined)?.namespace;
  } catch {
    namespace = undefined;
  }
  if (namespace === KERNEL_NAMESPACE) return undefined;
  return owner;
}

/**
 * The body of a stored or declared row with what the registry adds peeled
 * off: its `name` (the address a registration gives it) and the ADR-0010
 * envelope (`_packageId`, `_lock`, …). What is left is judged by the schema.
 */
function rowBody(item: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(item)) {
    if (key === 'name' || key.startsWith('_')) continue;
    body[key] = value;
  }
  return body;
}

/**
 * [ADR-0168 D3.2, D4.7] The difference the pair of `position`'s package keeps
 * on it, read from the engine registry's `position_extension` items (a code
 * pair's `positionExtensions` and the stored rows both register there, under
 * the position's name, stamped with the pair). A disabled pair's row is not
 * listed by the registry, so a disabled pair adjusts nothing.
 *
 * Throws {@link AuthzStoreUnavailableError} when the registry cannot be read:
 * an outage is never "no difference".
 */
export function readPositionAdjustment(
  registry: SecurityCatalogRegistry,
  position: SecurityCatalogEntry,
): PositionAdjustmentRead {
  let rows: readonly unknown[];
  try {
    rows = registry.listItems(POSITION_EXTENSION_TYPE) ?? [];
  } catch (error) {
    throw new AuthzStoreUnavailableError(`security catalog: registry (${POSITION_EXTENSION_TYPE})`, error);
  }
  const named = rows.filter((row): row is Record<string, unknown> => isRecord(row) && row.name === position.name);
  if (named.length === 0) return { status: 'none', skipped: [] };
  const owner = adjustablePositionOwner(registry as Partial<{ getPackage(id: string): { manifest?: unknown } | undefined }>, position);
  const pair = owner !== undefined ? customizationPackageId(owner) : undefined;
  const pairId = pair?.ok ? pair.value : undefined;
  const skipped: PositionAdjustmentSkip[] = [];
  let own: Record<string, unknown> | undefined;
  for (const row of named) {
    const writer = ownerOf(row) ?? null;
    if (pairId === undefined) {
      skipped.push({ packageId: writer, reason: 'untargetable-position' });
    } else if (writer !== pairId) {
      skipped.push({ packageId: writer, reason: 'not-the-pair' });
    } else if (own === undefined) {
      own = row;
    }
  }
  if (own === undefined || pairId === undefined) return { status: 'none', skipped };
  const parsed = PositionExtensionSchema.safeParse(rowBody(own));
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      status: 'unreadable',
      packageId: pairId,
      reason: first ? `${first.path.join('.') || '(root)'}: ${first.message}` : 'does not parse',
      skipped,
    };
  }
  if (parsed.data.extend !== position.name) {
    return {
      status: 'unreadable',
      packageId: pairId,
      reason: `extend: names '${parsed.data.extend}', but the row is filed under '${position.name}'`,
      skipped,
    };
  }
  return {
    status: 'adjusted',
    packageId: pairId,
    addSets: (parsed.data.addSets ?? []).map((entry) => ({
      name: entry.name,
      ...(entry.package !== undefined ? { package: entry.package } : {}),
    })),
    removeSets: [...(parsed.data.removeSets ?? [])],
    ...(parsed.data.basedOn !== undefined ? { basedOn: parsed.data.basedOn } : {}),
    skipped,
  };
}

/** The scope an added set is read in (module doc). */
function addedSetScope(entry: PositionAddedSet): SecurityCatalogReferenceScope {
  return entry.package !== undefined
    ? { packageId: entry.package, holderOnly: true }
    : { callerPackageId: null };
}

/**
 * [ADR-0168 D3.2] The sets `position` distributes, each with the scope the
 * catalog reads it in — THE function every reader of a position's sets calls
 * (module doc). `position` is the catalog's entry, unchanged: its
 * `definition` is the app's own object (difference D).
 *
 * A catalog without {@link SecurityCatalogReader.positionAdjustment} (a
 * hand-made reader) has no differences to read: the declared list answers.
 */
export async function positionGrantedSets(
  catalog: SecurityCatalogReader,
  position: SecurityCatalogEntry,
): Promise<PositionGrantedSets> {
  const declared = declaredPositionSetNames(position.definition);
  const appSet = (name: string): PositionGrantedSet => ({ name, scope: { position }, origin: 'app' });
  const adjustment = typeof catalog.positionAdjustment === 'function'
    ? await catalog.positionAdjustment(position)
    : ({ status: 'none', skipped: [] } as PositionAdjustmentRead);
  if (adjustment.status === 'none') {
    return { sets: declared.map(appSet), declared, adjustment: 'none', added: [], removed: [], skipped: adjustment.skipped };
  }
  if (adjustment.status === 'unreadable') {
    // [D4.7] No set at all, the app's own included: never the app's default.
    return {
      sets: [],
      declared,
      adjustment: 'unreadable',
      added: [],
      removed: [],
      adjustmentPackageId: adjustment.packageId,
      skipped: adjustment.skipped,
    };
  }
  const removed = new Set(adjustment.removeSets);
  const sets: PositionGrantedSet[] = declared.filter((name) => !removed.has(name)).map(appSet);
  for (const entry of adjustment.addSets) {
    // Listed once: a set the app now declares stays in the app's place, and a
    // name the customer wrote twice is one set.
    // A set is named once per position (the readers key a position's sets by
    // name): a name the app declares — kept or removed — stays the app's.
    if (declared.includes(entry.name)) continue;
    if (sets.some((s) => s.name === entry.name)) continue;
    sets.push({
      name: entry.name,
      scope: addedSetScope(entry),
      origin: 'added',
      ...(entry.package !== undefined ? { package: entry.package } : {}),
    });
  }
  return {
    sets,
    declared,
    adjustment: 'adjusted',
    added: adjustment.addSets,
    removed: declared.filter((name) => removed.has(name)),
    adjustmentPackageId: adjustment.packageId,
    skipped: adjustment.skipped,
  };
}

/**
 * {@link positionGrantedSets} for a position by name, or `undefined` when the
 * catalog holds no position of that name (it distributes nothing).
 */
export async function positionGrantedSetsByName(
  catalog: SecurityCatalogReader,
  positionName: string,
): Promise<{ entry: SecurityCatalogEntry; granted: PositionGrantedSets } | undefined> {
  const entry = await catalog.resolve('position', positionName);
  if (!entry) return undefined;
  return { entry, granted: await positionGrantedSets(catalog, entry) };
}
