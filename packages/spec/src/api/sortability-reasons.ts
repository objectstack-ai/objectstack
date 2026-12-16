// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The per-field sortability reasons and the one caveat, as plain values; the
 * served sortability shapes that carry them are `./sortability.zod.ts`.
 *
 * Zod-free, so a browser's first load reads them without the schema graph
 * (`@objectstack/spec/browser-safe`, #40029).
 */

/**
 * The storage-backed per-field reason: the field's type is virtual
 * (computed on read, no stored column — `SEARCH_VIRTUAL_TYPES`), so both
 * runtime doors refuse an ORDER BY over it with `400 INVALID_SORT`.
 */
export const FIELD_UNSORTABLE_VIRTUAL_TYPE = 'virtual-type' as const;

/**
 * The author-declared per-field reason: the field carries `sortable: false`,
 * so the Data API's ingress door refuses an ORDER BY over it with
 * `400 INVALID_SORT`, though a stored column stands behind it.
 */
export const FIELD_UNSORTABLE_AUTHOR_DECLARED = 'author-declared' as const;

/**
 * The one advisory caveat: the field is a platform-injected anchor on an
 * ADR-0015 `external` object, registered with no storage behind it (#7865 /
 * #10474). The sort is ACCEPTED by the runtime but is silently dropped when
 * the remote table carries no such column — a degradation the platform cannot
 * prove either way at serve time.
 */
export const FIELD_SORTABLE_UNPROVISIONED_ANCHOR = 'unprovisioned-anchor' as const;
