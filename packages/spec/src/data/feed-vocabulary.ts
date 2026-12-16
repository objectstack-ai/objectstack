// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record activity component's two vocabularies as plain arrays: the feed
 * item types and the feed filter modes.
 *
 * Declared here (#40029, the enum twins) so a browser consumer can read the
 * values without linking zod: `./feed.zod.ts` builds `FeedItemType` and
 * `FeedFilterMode` from these arrays (`z.enum(FEED_ITEM_TYPES)`, one
 * declaration of the values) and re-exports both, so `@objectstack/spec/data`
 * serves the SAME arrays `@objectstack/spec/browser-safe` does, and
 * `FeedItemType.options` keeps listing the same values in the same order. What
 * the two vocabularies mean, and why `FeedItemType` is guidance rather than the
 * value domain of `sys_activity.type`, is documented on the enums in
 * `./feed.zod.ts`. This module is in the `./browser-safe` graph, which
 * `check:browser-reachable-entries` holds zod-free across every chunk it
 * reaches — ⛔ no `zod` import here, direct or through a relative hop.
 */

/** The values of `FeedItemType` (`./feed.zod.ts`), in its order. */
export const FEED_ITEM_TYPES = [
  'comment',
  'field_change',
  'task',
  'event',
  'email',
  'call',
  'note',
  'file',
  'record_create',
  'record_delete',
  'approval',
  'sharing',
  'system',
] as const;

/** The values of `FeedFilterMode` (`./feed.zod.ts`), in its order. */
export const FEED_FILTER_MODES = [
  'all',
  'comments_only',
  'changes_only',
  'tasks_only',
] as const;
