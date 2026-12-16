// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
// The two vocabularies' values, declared zod-free so `@objectstack/spec/browser-safe`
// can serve them (#40029); re-exported here so `./data` serves the same arrays.
import { FEED_FILTER_MODES, FEED_ITEM_TYPES } from './feed-vocabulary';

export { FEED_FILTER_MODES, FEED_ITEM_TYPES } from './feed-vocabulary';

/**
 * Activity-timeline UI config enums, and the `sys_activity.type` built-in set.
 *
 * The `service-feed` backend was retired (ADR-0052 §5 / #1955); `sys_comment` /
 * `sys_activity` are the canonical record-collaboration/timeline backend. The two
 * enums here configure the record activity component (`RecordActivityProps` in
 * `../ui/component.zod.ts`). `FeedFilterMode` is pure UI configuration, but
 * `FeedItemType` is not backend-free: it has no backend *import*, yet it is the
 * TARGET of the map UI consumers apply to the `sys_activity.type` column — a
 * backend *coupling* — and that column's vocabulary is OPEN and
 * author-extensible (maintainer ruling 2026-08-24, commit 88b9d749a). `FeedItemType` is
 * therefore the built-in guidance half of that map, never the value domain of
 * an authoring surface: `RecordActivityProps.types` accepts contributed kinds
 * beyond it (commit 1a6a19c31), and consumers must map unknown `sys_activity.type` values
 * to a fallback rather than drop them. `SYS_ACTIVITY_BUILTIN_TYPES` below is
 * the published built-in vocabulary of the `sys_activity.type` column,
 * co-located with `FeedItemType` because UI consumers map one onto the other.
 * (A later `feed` → `activity` rename is tracked separately.)
 */

/**
 * Feed Item Type
 * Unified activity types for the record timeline.
 * Covers comments, field changes, tasks, events, and system activities.
 */
export const FeedItemType = z.enum(FEED_ITEM_TYPES);
export type FeedItemType = z.input<typeof FeedItemType>;

/**
 * Feed Filter Mode
 * Controls which feed item types to display in the timeline.
 */
export const FeedFilterMode = z.enum(FEED_FILTER_MODES);
export type FeedFilterMode = z.input<typeof FeedFilterMode>;

/**
 * The platform's BUILT-IN set of `sys_activity.type` values — the single source
 * the `sys_activity` object declaration (`@objectstack/plugin-audit`) and UI
 * consumers read, so the built-in vocabulary can no longer drift between them
 * (#11807: objectui's hand-copied census missed `scheduled` on the very day
 * #11522 declared it).
 *
 * ## Built-in set, NOT the column's value domain
 *
 * `sys_activity.type` is an OPEN, author-extensible vocabulary (maintainer
 * ruling 2026-08-24, commit 88b9d749a): this list is the floor the platform itself writes
 * and offers in pickers/filters, never the ceiling of legal values. An app may
 * contribute its own values — the sanctioned authoring channel is
 * `activityMilestones[].type` (ADR-0052 §5b.2, `z.string()`, forwarded
 * verbatim), and a script body adds one through `ctx.activity.append`
 * (capability `activity.append`, input `BodyActivityAppendInputSchema`)
 * — and an undeclared value is stored verbatim, not rejected. The door refuses
 * only the values in {@link SYS_ACTIVITY_PLATFORM_TYPES}, which name what the
 * platform itself recorded.
 *
 * What that binds for a consumer of this constant:
 *
 * - ⛔ Never use it to validate, reject, or filter OUT values. A row whose
 *   `type` is not in this set is legitimate; render it (generic fallback), do
 *   not drop it. Every CLOSED map over this vocabulary is a bug (commit 88b9d749a).
 * - It is deliberately a plain `as const` tuple rather than a `z.enum`: a Zod
 *   schema here would read as a validator and quietly re-close the vocabulary.
 * - This is a different vocabulary from {@link FeedItemType}: `FeedItemType` is
 *   the UI timeline item-type enum; UI code MAPS `sys_activity.type` onto it
 *   and must map unknown values to a fallback, not drop them.
 *
 * Adding or removing an entry is a contract change on a published surface (that
 * is the point — drift becomes a red gate instead of a rendering bug): it must
 * ship with a changeset, and the writer census in
 * `plugin-audit/src/objects/sys-activity-type-vocabulary.test.ts` must be
 * re-done in the same PR (that test goes red until it is).
 */
export const SYS_ACTIVITY_BUILTIN_TYPES = [
  'created',
  'updated',
  'deleted',
  'commented',
  'mentioned',
  'shared',
  'assigned',
  'completed',
  'scheduled',
  'login',
  'logout',
  'system',
] as const;

/**
 * One built-in `sys_activity.type` value — derived from
 * {@link SYS_ACTIVITY_BUILTIN_TYPES}. The column's runtime value domain is
 * wider (`string`): the vocabulary is open and author-extensible (commit 88b9d749a), so
 * code that READS rows must type the column as `string` and treat this union as
 * the known-built-in narrowing only.
 */
export type SysActivityBuiltinType = (typeof SYS_ACTIVITY_BUILTIN_TYPES)[number];

/**
 * The `sys_activity.type` values only the platform records: what happened to a
 * record (`created` / `updated` / `deleted`), the collaboration events the
 * platform writes (`commented` / `mentioned` / `shared` / `assigned`), sign-in
 * events and `system`. An app adds timeline entries through the activity door
 * (`ctx.activity.append`), which refuses these values, so an entry an app wrote
 * cannot read as one the platform recorded. Every other value, built-in
 * (`completed`, `scheduled`) or author-contributed, stays open to apps.
 */
export const SYS_ACTIVITY_PLATFORM_TYPES = [
  'created',
  'updated',
  'deleted',
  'commented',
  'mentioned',
  'shared',
  'assigned',
  'login',
  'logout',
  'system',
] as const satisfies readonly SysActivityBuiltinType[];
