// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a LOOSE metadata item is, read off the item a `/meta` list serves
 * (ADR-0084, amended 2026-11-26): bound to no package, and not a record the
 * platform registered.
 *
 * One declaration for both sides of `GET /meta/_loose-counts` (#42690): the
 * server counts with it, and the console draws its "Loose" list and its
 * banner with it, so a count and the list behind it cannot disagree about one
 * row.
 *
 * Zod-free, so a browser's first load reads it without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * The pseudo-package id a row written through the database door may carry. It
 * names no package, so an item carrying it belongs to none.
 */
const DATABASE_PSEUDO_PACKAGE = 'sys_metadata';

/** The `_provenance` the platform's own registration stamps (`MetadataProvenanceSchema`). */
const PLATFORM_PROVENANCE = 'platform';

/**
 * Whether a served metadata item belongs to no package: its `_packageId` is
 * absent, empty, or the database's pseudo-package.
 */
export function isPackageLessMetadataItem(item: { _packageId?: unknown } | null | undefined): boolean {
  const packageId = item?._packageId;
  return typeof packageId !== 'string' || packageId === '' || packageId === DATABASE_PSEUDO_PACKAGE;
}

/**
 * Whether a served metadata item is loose: {@link isPackageLessMetadataItem},
 * and not a record the platform registered. The move door
 * (`POST /packages/:id/move-in`) refuses a platform record `NOT_LOOSE`, so
 * counting one would offer a move the door never makes (#38776).
 */
export function isLooseMetadataItem(
  item: { _packageId?: unknown; _provenance?: unknown } | null | undefined,
): boolean {
  return isPackageLessMetadataItem(item) && item?._provenance !== PLATFORM_PROVENANCE;
}
