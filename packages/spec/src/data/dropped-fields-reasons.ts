// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The reasons a write-path strip event (`DroppedFieldsEventSchema`) can carry,
 * as a plain array.
 *
 * Declared here (#40029, the enum twins) so a browser consumer can read the
 * vocabulary without linking zod: `./data-engine.zod.ts` builds the event's
 * `reason` member from this array (`z.enum(DROPPED_FIELDS_REASONS)`, one
 * declaration of the values) and re-exports it, so `@objectstack/spec/data`
 * serves the SAME array `@objectstack/spec/browser-safe` does, and
 * `DroppedFieldsEventSchema.shape.reason.options` keeps listing the same values
 * in the same order. What each reason means, and why the vocabulary is widened
 * rather than force-fitted, is documented on the schema's `reason` member. This
 * module is in the `./browser-safe` graph, which
 * `check:browser-reachable-entries` holds zod-free across every chunk it
 * reaches — ⛔ no `zod` import here, direct or through a relative hop.
 */

/** The values of `DroppedFieldsEventSchema`'s `reason` (`./data-engine.zod.ts`), in its order. */
export const DROPPED_FIELDS_REASONS = ['readonly', 'readonly_when', 'primary_key', 'computed', 'stored_expression'] as const;
