// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The API operation vocabulary as plain arrays; the authored `apiMethods` enum
 * and the operation schema built from these are in `./object.zod.ts`, which
 * re-exports both arrays.
 *
 * Zod-free, so a browser reads the derivation over them (`./api-derivation`)
 * without the schema graph (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * The eight RETIRED legacy `apiMethods` values (#3543, P2 of #3391). Each is
 * DERIVED from the six primitives by the spec's single derivation table
 * (`API_METHOD_DERIVATION` in `api-derivation.ts`) — an author never declares
 * them. A stored/authored legacy value is stripped at parse by
 * `stripLegacyApiMethods` (`./object.zod.ts`) (canonicalize-and-warn, never a hard parse
 * failure): real metadata does not upgrade in lockstep with the spec, so this
 * tolerance is a PERMANENT compatibility layer, not a one-release transition.
 */
export const LEGACY_API_METHODS = [
  'upsert', 'aggregate', 'history', 'search', 'restore', 'purge', 'import', 'export',
] as const;
export type LegacyApiMethod = (typeof LEGACY_API_METHODS)[number];

/**
 * The canonical serialization order of the EFFECTIVE operation vocabulary —
 * the declaration order of the pre-#3543 fourteen-value enum, preserved
 * verbatim so the wire contract (405 `allowed` array, `/me/permissions`
 * `apiOperations`) is byte-stable across the shrink.
 */
export const API_OPERATION_ORDER = [
  'get', 'list', 'create', 'update', 'delete', 'upsert', 'bulk',
  'aggregate', 'history', 'search', 'restore', 'purge', 'import', 'export',
] as const;

/**
 * An effective API operation — the vocabulary of gates and wire serialization:
 * the six authored primitives plus the eight derived verbs. Authors declare
 * `ApiMethod`; servers derive and speak THIS (see `api-derivation.ts`).
 */
export type ApiOperation = (typeof API_OPERATION_ORDER)[number];
