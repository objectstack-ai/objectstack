// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The record-level and bulk data event names as plain arrays.
 *
 * Declared here (#40029, the enum twins) so a browser consumer — the client
 * SDK's realtime subscriptions read the full list — can have the values
 * without linking zod: `./events.zod.ts` builds `DataEventType` and
 * `BulkDataEventType` from these arrays (`z.enum(DATA_EVENT_TYPES)`, one
 * declaration of the values) and re-exports both, so `@objectstack/spec/api`
 * serves the SAME arrays `@objectstack/spec/browser-safe` does, and
 * `DataEventType.options` keeps listing the same values in the same order. What
 * each event means, and why there is no `data.field.changed` and no
 * `data.records.created`, is documented on the enums in `./events.zod.ts`. This
 * module is in the `./browser-safe` graph, which
 * `check:browser-reachable-entries` holds zod-free across every chunk it
 * reaches — ⛔ no `zod` import here, direct or through a relative hop.
 */

/** The values of `DataEventType` (`./events.zod.ts`), in its order. */
export const DATA_EVENT_TYPES = [
  'data.record.created',
  'data.record.updated',
  'data.record.deleted',
  'data.record.restored',
] as const;

/** The values of `BulkDataEventType` (`./events.zod.ts`), in its order. */
export const BULK_DATA_EVENT_TYPES = [
  'data.records.updated',
  'data.records.deleted',
] as const;
