// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The keys objectui's console writes onto a stored view row and reads back.
 *
 * Moved verbatim out of `./view.zod.ts` (#40029) so a browser consumer can read
 * it without linking zod: `./view.zod.ts` re-exports every name from here, so
 * `@objectstack/spec/ui` serves the SAME objects it always did, and
 * `@objectstack/spec/browser-safe` serves them too. This module is in the
 * `./browser-safe` graph, which `check:browser-reachable-entries` holds zod-free
 * across every chunk it reaches — ⛔ no `zod` import here, direct or through a
 * relative hop.
 */

import type { ViewMetadataBranch } from './view.zod';

/**
 * [#20456] The console's round-trip keys on a stored `view` row: every
 * top-level key objectui's console WRITES onto a stored row and READS BACK,
 * mapped to the {@link VIEW_METADATA_MEMBERS} branches whose rows the console
 * writes it on. Each is declared, with its meaning, on each of those members,
 * so a parse of the row keeps it. This is the spec symbol the ADR-0005
 * appendix (c) amendment cites: "every round-trip key is declared" means this
 * record, closed by `view-console-round-trip-keys.test.ts`.
 *
 * Measured on objectstack#20456 against objectui at the `.objectui-sha` pin:
 * a syntax walk of property reads in the console's stored-view readers,
 * crossed with the console's write bodies run through
 * {@link ViewMetadataSchema}. Keys that census found and deliberately left
 * OFF this record, with the declared spelling each one maps to:
 *
 * - `objectName` / `object_name` → `object` (declared, required on both
 *   overlays). The console stamps `objectName` onto rows it has read, and a
 *   saved view's toolbar save writes it back; every reader already falls back
 *   to `object`.
 * - a top-level `id` / `_id` → `name`. The console reads them only when a row
 *   has no `name`, and the write path stamps `name` on every row.
 * - `filter[].id` / `sort[].id` → {@link VIEW_CONSOLE_ROW_DECORATIONS}, removed
 *   before the parse by {@link stripViewConsoleDecorations}. The builders mint
 *   a fresh id for a row that has none, so a parsed row loses nothing the
 *   console shows.
 * - a bare-array `exportOptions` → the object form, which the parse already
 *   lifts it to and the export menu reads (`exportOptions.formats`).
 * - `_draft` / `_diagnostics` → `METADATA_READ_DECORATIONS`
 *   (`kernel/metadata-read-decorations.ts`): stamped on the read, stripped
 *   before the write, never stored.
 *
 * ⛔ Not a registry to grow by hand. A new entry is a new console write that
 * the census measured, declared on its members in the same change.
 */
export const VIEW_CONSOLE_ROUND_TRIP_KEYS = {
  isDefault: ['viewItem', 'listOverlay'],
  isPinned: ['viewItem', 'listOverlay'],
  sortOrder: ['viewItem', 'listOverlay'],
  visibility: ['viewItem', 'listOverlay'],
  _isOverride: ['listOverlay'],
} as const satisfies Record<string, readonly ViewMetadataBranch[]>;
