// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { lazySchema } from '../shared/lazy-schema';

// Declared in the zod-free `./loose-metadata-item`, so a browser's first load reads
// them without this schema module (`@objectstack/spec/browser-safe`).
export { isLooseMetadataItem, isPackageLessMetadataItem } from './loose-metadata-item';

/**
 * ## `GET /api/v1/meta/_loose-counts` — how many items belong to no package (#42690)
 *
 * Setup's installed-apps page tells an administrator how many items of the
 * environment belong to no package. It used to learn that by reading every
 * writable metadata type's whole list: 33 requests and 1.5 MB on the showcase
 * for, usually, no banner at all. This read answers the numbers.
 *
 * ## The numbers
 *
 * A type's count is the number of rows `GET /meta/:type` would serve THIS
 * caller that are loose ({@link isLooseMetadataItem},
 * `./loose-metadata-item.ts`): the server builds each list through the chain
 * that door runs, so a row the caller may not open is not counted. ⛔ Never a
 * count of stored rows, which would name items the list behind the number does
 * not show.
 *
 * Every type that takes a runtime write (`allowRuntimeCreate` or
 * `allowEnvironmentOverlay` on `GET /meta`) is in exactly one of the two
 * members: `counts` when its list was built, a zero included, and `uncounted`
 * when it was not. A reader that adds the counts up says so while `uncounted`
 * names a type it draws. A metadata store that cannot be read fails the whole
 * request and is never a zero.
 *
 * ## The door
 *
 * Admission is the `/meta` family's. The query set is CLOSED and empty: a
 * query parameter is refused `400 VALIDATION_ERROR`, naming it. No request
 * schema is declared, because the door reads no path id, no body and no
 * parameter. The leading underscore keeps the segment clear of every metadata
 * type name, as `_drafts` is, so the path shadows no `GET /meta/:type`.
 *
 * Enveloped: the door answers `{ success, data }`, and
 * {@link GetLooseItemCountsResponseSchema} declares the `data`. Strict at
 * every level: a member the door starts serving is a change to this
 * declaration first.
 */

/** One counted type of {@link GetLooseItemCountsResponseSchema}. */
export const LooseItemCountSchema = lazySchema(() => z.object({
  type: z.string().min(1).describe('The metadata type, in its singular spelling (e.g. `dashboard`).'),
  count: z.number().int().nonnegative().describe(
    'How many loose items of the type the caller\'s own `GET /meta/:type` list holds. An item is loose when it '
    + 'is bound to no package and is not a record the platform registered.',
  ),
}).strict().describe('How many items of one metadata type are loose, as `count` defines it.'));

/** `GET /api/v1/meta/_loose-counts` — the answer (`data` of the envelope). */
export const GetLooseItemCountsResponseSchema = lazySchema(() => z.object({
  counts: z.array(LooseItemCountSchema).describe(
    'One entry per metadata type that takes a runtime write and whose list could be built for this caller, in '
    + 'the order `GET /meta` lists the types. A type with none is here with `count: 0`.',
  ),
  uncounted: z.array(z.string().min(1)).describe(
    'The metadata types that take a runtime write and whose list could not be built for this caller, or that '
    + 'the caller may not list. Their items are in no count, so a total of `counts` is not complete while this '
    + 'is not empty.',
  ),
}).strict().describe(
  'Answer of `GET /api/v1/meta/_loose-counts`: per metadata type, how many of the items the caller may list '
  + 'are loose, as `count` defines it.',
));

export type LooseItemCount = z.input<typeof LooseItemCountSchema>;
/** Post-parse shape of {@link LooseItemCount} — defaults applied, transforms run (ADR-0122). */
export type LooseItemCountParsed = z.infer<typeof LooseItemCountSchema>;
export type GetLooseItemCountsResponse = z.input<typeof GetLooseItemCountsResponseSchema>;
/** Post-parse shape of {@link GetLooseItemCountsResponse} — defaults applied, transforms run (ADR-0122). */
export type GetLooseItemCountsResponseParsed = z.infer<typeof GetLooseItemCountsResponseSchema>;
