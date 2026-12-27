// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The metadata types stored per `(package, name)`, the types the history,
 * diff and rollback doors address by package, and the predicate a client asks
 * before it names a package on those doors; the request shapes the doors parse
 * are `./protocol.zod.ts`.
 *
 * Zod-free, so a browser's first load reads them without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

import { canonicalMetaUrlType } from '../meta-spelling/metadata-url-spelling';

/**
 * [ADR-0150 D3/D4, #32905] The metadata types stored per `(package, name)`:
 * one row per package for a name, so a name can have several holders. The one
 * list: `@objectstack/metadata`'s `PACKAGE_SLOTTED_STORE_TYPES` is built from
 * it. Which types the history doors address by package is the wider
 * {@link PACKAGE_ADDRESSED_HISTORY_META_TYPES}.
 */
export const PACKAGE_SLOTTED_METADATA_TYPES: readonly string[] = Object.freeze([
  'api', 'agent', 'skill', 'action', 'email_template', 'permission', 'flow', 'picklist', 'mapping', 'dataset',
  'webhook', 'tool', 'connector',
  // [ADR-0150 addendum 2026-11-25] the context pack, one slot per (package, name).
  'ai_context',
  // [ADR-0150 addendum 2026-11-25] the knowledge source, one slot per (package, name).
  'knowledge_source',
  // [ADR-0153 D11] a pull job saved at runtime, one per (package, name).
  'job',
]);

/**
 * Whether `type`, in any `/meta/:type` spelling (`flows` folds to `flow`), is
 * stored per `(package, name)` ({@link PACKAGE_SLOTTED_METADATA_TYPES}). A
 * client deciding whether to name a package on the history, diff and rollback
 * doors asks {@link isPackageAddressedHistoryMetaType}.
 */
export function isPackageSlottedMetaType(type: string): boolean {
  return PACKAGE_SLOTTED_METADATA_TYPES.includes(canonicalMetaUrlType(type));
}

/**
 * [#42948 ruling 7951138762, #43568, #43742, ADR-0150 D1/D3] The metadata types whose history,
 * diff and rollback doors take `?package=` (see
 * `HistoryMetaItemRequestSchema.packageId`, `./protocol.zod.ts`); on every
 * other type the doors refuse it `400`. A client names a package on those
 * doors only for a type listed here ({@link isPackageAddressedHistoryMetaType}).
 *
 * Every type stored per `(package, name)`
 * ({@link PACKAGE_SLOTTED_METADATA_TYPES}), and those the metadata service
 * still keeps by name alone while `sys_metadata` keeps one row per package for
 * a name: an item of theirs is one package's too, so a name two packages hold
 * needs the package named to say whose version is meant. [#43568] `doc` is one
 * of them: duplicating a package copies its docs under their own names, so the
 * copy's versions stood in the original's history and could be restored into it.
 * [#43742] So are `view`, `form`, `datasource`, `seed`, `translation`,
 * `position` and `external_catalog`, which two packages can each save under one
 * name. `object` and `capability` stay out: one package alone can hold a name.
 *
 * What a type needs before it joins the types kept by name:
 *
 *  - `sys_metadata` stores one row per package for a name of it, and every
 *    door that writes it can name the package;
 *  - the read of it naming a package answers that package's item, since the
 *    doors address the row that read serves (`historySlotOf`,
 *    `@objectstack/metadata-protocol`);
 *  - its versions saved before it joined name no package. They stay
 *    restorable only while one stored row holds the name, or its rows are one
 *    item (a declared override beside what it overrides, on `doc`, `view`,
 *    `form` and `translation`), and are not back-filled.
 *
 * Joining is enough for the rest: `SysMetadataRepository` records the writing
 * package on each new version of a listed type, the three doors take
 * `?package=` and refuse a request naming none where two rows hold the name
 * and are not one item, and the console names the package. It changes what those doors answer, so it
 * is declared as a narrowing with an ADR-0087 entry.
 */
export const PACKAGE_ADDRESSED_HISTORY_META_TYPES: readonly string[] = Object.freeze([
  ...PACKAGE_SLOTTED_METADATA_TYPES,
  // Kept by name alone in the metadata service, one row per package in `sys_metadata`.
  'dashboard', 'report', 'app', 'page', 'hook', 'book', 'analytics_cube', 'doc',
  // [#43742]
  'view', 'form', 'datasource', 'seed', 'translation', 'position', 'external_catalog',
]);

/**
 * Whether the history, diff and rollback doors of `type`, in any `/meta/:type`
 * spelling (`pages` folds to `page`), take `?package=`
 * ({@link PACKAGE_ADDRESSED_HISTORY_META_TYPES}).
 */
export function isPackageAddressedHistoryMetaType(type: string): boolean {
  return PACKAGE_ADDRESSED_HISTORY_META_TYPES.includes(canonicalMetaUrlType(type));
}
