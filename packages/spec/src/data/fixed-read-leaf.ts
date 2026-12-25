// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0155 D4] The pieces the engine-internal leaves share, built once:
 * ADR-0155's `SharedRecordIds` (`./shared-record-ids.ts`), ADR-0170's
 * `UnitSharedRecordIds` (`./unit-shared-record-ids.ts`), and ADR-0147's leaf
 * over `sys_member`, which is not built yet and adds its row here when its spec
 * card lands. ⛔ No record builds a private copy of anything below (ADR-0155
 * D4, "Sequencing").
 *
 * Each is a *fixed-read leaf*: a branded `$in` comparand that arrives
 * composed and compiles to a FIXED INNER READ — one platform table, one
 * projected column, a closed set of bound equality and membership predicates,
 * behind a blank-id guard, under system authority, with the tenant scope its
 * record rules (none for any: ADR-0147 D-b, ADR-0155 ① ruled A, ADR-0170 D3).
 * That is one mechanism, and this module declares its two shared halves:
 *
 *  - **The description** ({@link FixedInnerRead}). Each leaf supplies its own
 *    ({@link fixedInnerReadOf}), and each evaluator (`driver-sql`, the Turso
 *    remote transport, `driver-memory`, the analytics native compiler) builds
 *    its compile of the description once. ⛔ No evaluator restates a leaf's
 *    predicate by hand.
 *  - **The brand dispatch** ({@link fixedReadLeafBrandOf},
 *    {@link isFixedReadLeaf}). The comparand-shape door admits these leaves
 *    through ONE option that names the brands it admits,
 *    `admitFixedReadLeaves` (`./filter-comparand-shape.ts`), not one flag per
 *    brand; this dispatch is what that option reads.
 *
 * What is per leaf and never shared: the brand, its factory and guard, its
 * meaning and its producer; what it compiles to OUTSIDE its subquery (ADR-0147
 * ORs a caller arm in; the two share-grant leaves are the subquery alone); and
 * what an evaluator that cannot run it answers. The executor seam that passes these
 * leaves through (position, verb, recipient, descent into composed scopes, the
 * two classes it recognises) is the engine's, built once in
 * `@objectstack/objectql` (ADR-0155 plan step 2).
 *
 * ## What every evaluator owes the description
 *
 * `field IN (SELECT column FROM table WHERE <each equals> AND <each memberOf>
 * AND column IS NOT NULL AND column <> '')`, where `field` is the one whose
 * `$in` the leaf is, or the in-process equivalent:
 *
 *  - **The blank-id guard is the mechanism's, on every leaf**, so it is not a
 *    field: a NULL in the subquery would make a negation (`id NOT IN (…)`)
 *    answer no row at all, and an empty id names no record.
 *  - **System authority.** No row-level security, sharing or field-level
 *    security applies to the inner table. The read is never routed through the
 *    engine's own read path, so no middleware and no find hook runs on it.
 *  - **The tenant scope is {@link FixedInnerRead.tenantScope}**, which is
 *    `'none'` for every leaf declared today: ⛔ the evaluator does not apply its
 *    own tenant scope to the inner read. The OUTER statement's tenant wall is
 *    untouched.
 *  - **Set semantics.** Several matching rows on one id are one member. ⛔ No
 *    `EXISTS`, no correlated form, no join.
 *  - **Same datasource.** The inner table is read on the datasource the outer
 *    object is bound to; an object bound to another one is the engine seam's to
 *    recognise before any driver is called.
 *
 * Every value here is frozen, and {@link fixedInnerReadOf} answers a fresh one
 * per call.
 */

import { SHARED_RECORD_IDS_BRAND, SharedRecordIds, isSharedRecordIds } from './shared-record-ids';
import { UNIT_SHARED_RECORD_IDS_BRAND, UnitSharedRecordIds, isUnitSharedRecordIds } from './unit-shared-record-ids';

/**
 * [ADR-0155 D4] The fixed inner read a fixed-read leaf denotes: the set of
 * {@link column} values over the rows of {@link table} that every
 * {@link equals} and every {@link memberOf} predicate admits, with the blank-id
 * guard, under system authority.
 */
export interface FixedInnerRead {
  /** The one platform table the read is of. */
  readonly table: string;
  /** The one column it projects; the leaf's members are its values. */
  readonly column: string;
  /** Bound equality predicates, ANDed: column → the value it must equal. */
  readonly equals: Readonly<Record<string, string>>;
  /** Bound membership predicates, ANDed: column → the non-empty list of values it must be one of. */
  readonly memberOf: Readonly<Record<string, readonly string[]>>;
  /**
   * The tenant scope the leaf's record rules for the inner read. `'none'`: the
   * evaluator applies no tenant scope to it (ADR-0155 ① ruled A; ADR-0147 D-b).
   * A literal, so a leaf whose record ever rules otherwise widens this type and
   * every evaluator has to answer the new value.
   */
  readonly tenantScope: 'none';
}

/** The brand of every fixed-read leaf declared in this package. ADR-0147's leaf adds its own. */
export type FixedReadLeafBrand = typeof SHARED_RECORD_IDS_BRAND | typeof UNIT_SHARED_RECORD_IDS_BRAND;

/**
 * [ADR-0155 D4, O1 as ruled] The name of every fixed-read leaf declared in
 * this package, by its factory's name: what a driver lists in
 * `DriverCapabilities.fixedReadLeaves` (`./driver.zod.ts`) to say that it
 * evaluates the leaf. ADR-0147's leaf adds its own.
 *
 * A name and not the brand, because a capability is declared data and a
 * `unique symbol` cannot be a value of a schema; {@link fixedReadLeafNameOf}
 * is the one mapping from a leaf, and so from its brand, to its name.
 */
export const FIXED_READ_LEAF_NAMES = Object.freeze(['SharedRecordIds', 'UnitSharedRecordIds'] as const);

/** One of {@link FIXED_READ_LEAF_NAMES}. */
export type FixedReadLeafName = (typeof FIXED_READ_LEAF_NAMES)[number];

/** Every fixed-read leaf declared in this package. ADR-0147's leaf adds its own. */
export type FixedReadLeaf = SharedRecordIds | UnitSharedRecordIds;

/**
 * One row per fixed-read leaf: its brand, its name, its guard and its
 * description. `innerRead` is each factory's own, so its parameter is that
 * row's leaf alone; {@link fixedInnerReadOf} calls it only behind the row's guard.
 *
 * Each guard refuses a value that carries any symbol-keyed property besides its
 * own brand, so the guards are disjoint and at most one row answers for any
 * value. Not exported: a caller names the brands it admits; ⛔ nothing offers
 * "every brand" as one value.
 */
const FIXED_READ_LEAVES: readonly {
  readonly brand: FixedReadLeafBrand;
  readonly name: FixedReadLeafName;
  readonly is: (value: unknown) => boolean;
  readonly innerRead: (leaf: never) => FixedInnerRead;
}[] = Object.freeze([
  Object.freeze({
    brand: SHARED_RECORD_IDS_BRAND,
    name: 'SharedRecordIds',
    is: isSharedRecordIds,
    innerRead: SharedRecordIds.innerRead,
  }),
  Object.freeze({
    brand: UNIT_SHARED_RECORD_IDS_BRAND,
    name: 'UnitSharedRecordIds',
    is: isUnitSharedRecordIds,
    innerRead: UnitSharedRecordIds.innerRead,
  }),
]);

/**
 * The brand of the fixed-read leaf `value` is, or `undefined` when it is none:
 * an unbranded copy, a `ReadableIds` leaf, a list, `null` and every primitive.
 */
export function fixedReadLeafBrandOf(value: unknown): FixedReadLeafBrand | undefined {
  return FIXED_READ_LEAVES.find((row) => row.is(value))?.brand;
}

/**
 * The name of the fixed-read leaf `value` is ({@link FIXED_READ_LEAF_NAMES}),
 * or `undefined` when it is none, exactly where {@link fixedReadLeafBrandOf}
 * answers `undefined`. What an evaluator's declaration is matched against.
 */
export function fixedReadLeafNameOf(value: unknown): FixedReadLeafName | undefined {
  return FIXED_READ_LEAVES.find((row) => row.is(value))?.name;
}

/**
 * Is `value` a fixed-read leaf — and, when `brands` is given, one of those
 * brands? An evaluator asks it without `brands` to recognise every leaf it owes
 * an answer for; the comparand-shape door asks it with the brands its caller
 * names.
 */
export function isFixedReadLeaf(value: unknown, brands?: readonly FixedReadLeafBrand[]): value is FixedReadLeaf {
  // A `brands` that is not a list (an untyped caller's `true`, a string) names
  // no brand, so it admits nothing.
  if (brands !== undefined && !Array.isArray(brands)) return false;
  const brand = fixedReadLeafBrandOf(value);
  return brand !== undefined && (brands === undefined || brands.includes(brand));
}

/**
 * The fixed inner read `leaf` denotes, from the leaf's own description
 * (its own factory's `innerRead`).
 *
 * @throws TypeError when `leaf` is not a fixed-read leaf: ⛔ an evaluator never
 *         reads one as an ordinary comparand, and never reads a non-leaf as one.
 */
export function fixedInnerReadOf(leaf: FixedReadLeaf): FixedInnerRead {
  const row = FIXED_READ_LEAVES.find((candidate) => candidate.is(leaf));
  if (row === undefined) {
    throw new TypeError(
      'fixedInnerReadOf() needs a branded fixed-read leaf (' + `${FIXED_READ_LEAF_NAMES.join(', ')}), received ` +
        `${leaf === null ? 'null' : Array.isArray(leaf) ? 'an array' : typeof leaf}` +
        `${leaf !== null && typeof leaf === 'object' && !Array.isArray(leaf) ? ' without a fixed-read leaf brand' : ''}.`,
    );
  }
  // The row's guard admitted `leaf`, so it is the one this row describes.
  return row.innerRead(leaf as never);
}
