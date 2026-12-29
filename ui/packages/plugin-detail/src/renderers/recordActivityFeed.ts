/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 *
 * `record:activity` — the pure half (objectui#3165).
 *
 * Five things live here, all testable without a DOM:
 *
 *  1. the `sys_activity` row → {@link FeedItem} map the block's self-fetch
 *     uses (the same map `RecordDetailView` applies to the rows it merges
 *     into its own feed — one shape for one table);
 *  2. {@link applyFeedConfig}, the filter/pagination pipeline that turns the
 *     block's DECLARED inputs (`types` / `showCompleted` / `unifiedTimeline`
 *     / `limit`) into observable behaviour;
 *  3. {@link isRefusedFeedRead}, which tells a REFUSED feed read from an empty
 *     or failed one. The block's self-fetch and `RecordDetailView`'s two feed
 *     reads use the same verdict (objectui#11195);
 *  4. {@link foldFeedItems}, which folds a run of consecutive updates by one
 *     actor into one timeline row (objectstack#25959). `RecordActivityTimeline`
 *     renders its answer;
 *  5. {@link withReaderRecordName}, which names the page record in an
 *     activity summary as the reader reads it, not as the writer did
 *     (objectstack#29962). `RecordActivityTimeline` applies it.
 *
 * (2) exists as its own function on purpose. Before #3165 every one of those
 * inputs was a filter over a feed that was hard-coded empty — declared,
 * published to `sdui.manifest.json`, inert (objectstack#4413's shape). Making
 * them filter *whatever items the block has* — host-supplied or self-fetched —
 * is what stops the declaration from lying, and keeping the rule in one pure
 * function is what lets a test assert it directly rather than through a DOM.
 *
 * Enum membership is read from `@objectstack/spec` at runtime, never re-typed
 * here: a hand copy of a spec enum is how `FEED_TYPE_ICONS` lost six of the
 * thirteen feed types (objectstack#4115).
 */

import { FEED_FILTER_MODES, FEED_ITEM_TYPES, RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES } from '@objectstack/spec/browser-safe';
import { activityRowDetailsWithheld } from '@object-ui/core';
import { interpolateNames } from '@object-ui/i18n';
import {
  activityConnectedApp,
  composeConnectedAppActor,
  type ConnectedAppActorTemplates,
  type PerformerActorFacts,
} from './connectedAppActor';
import { classifyLoadError } from '@object-ui/react';
import { recordDisplayValueAt, resolveNameField } from '@object-ui/core';
import type { FeedItem, FeedItemType, FieldChangeEntry } from '@object-ui/types';
import type { FeedFilterMode } from '../RecordActivityTimeline';
import { companyChangeOf } from '../companyChange';

const FILTER_MODE_VALUES: readonly string[] = FEED_FILTER_MODES;
const FEED_ITEM_TYPE_VALUES: readonly string[] = FEED_ITEM_TYPES;

/** Spec default for `RecordActivityProps.limit`. */
export const DEFAULT_ACTIVITY_LIMIT = 20;

/**
 * `sys_activity.type` → `FeedItem.type`.
 *
 * Meant to be one reading with the map `RecordDetailView` uses when it merges
 * `sys_activity` into the discussion feed. Two renderers that disagree about what a `created` row IS would put
 * the same record's history under two different icons depending on which block
 * an author reached for, so the richer `record_create` / `record_delete` /
 * `sharing` feed types the spec offers are NOT used here — adopting them is a
 * change to that shared map, not to this block.
 *
 * ⚠️ That copy is a hand-written literal in `app-shell`, not an import of this
 * one, and nothing fails when the two disagree — so the `scheduled` entry below
 * is currently present here and absent there. Tracked as objectui#5878; fixing
 * it means the second copy reading this export, which is a different package's
 * surface than this card's.
 *
 * `commented` / `mentioned` map to nothing because their content lives in
 * `sys_comment` (with reactions and threading attached) — a host that has both
 * merges the comment rows, and the block on its own has no comment write path
 * to pair them with. `login` / `logout` are account events, not record
 * activity.
 *
 * ## Two vocabularies, not one (objectui#5840)
 *
 * The keys were originally set-equal to plugin-audit's declared
 * `sys_activity.type` select options, and the test pinned exactly that. They no
 * longer are, because those options are **not** what the column stores:
 *
 *  - Every field on `sys_activity` is `readonly: true`, and objectql's
 *    `validateRecord` skips readonly fields on both the insert and the update
 *    branch. The eleven-value enum is therefore documentation, not a contract —
 *    an undeclared value is written silently (measured upstream by
 *    plugin-audit's own `sys-activity-type-vocabulary.test.ts`).
 *  - The platform itself forwards author-declared values into the column:
 *    ADR-0052 §5b.2 `activityMilestones[].type` is applied verbatim by
 *    plugin-audit's `audit-writers.ts` (`if (milestone.type) activityType =
 *    milestone.type`). That is how `completed` is produced, and it is a general
 *    door, not a special case. A row that door wrote also carries
 *    `metadata.kind: 'milestone'`, and the mapper overrides this table's
 *    `completed` entry for it: see {@link MILESTONE_ACTIVITY_FEED_TYPE}
 *    (objectui#12106).
 *
 * So `scheduled` is a value that is written, stored and queryable while being
 * undeclared upstream. Dropping it was not a decision this map made; it was the
 * absence of one. Its producer is HotCRM's activity-action factory
 * (`src/sales/actions/activity-actions.ts`, once `src/actions/global.actions.ts`
 * — `type: EVENT_STATUS === 'held' ? 'completed' : 'scheduled'`), which builds
 * `log_call`, `log_meeting` and `schedule_meeting` for `crm_lead`,
 * `crm_contact`, `crm_account`, `crm_opportunity` and `crm_case`: the held
 * branch reached the timeline, the scheduled branch never did.
 *
 * `scheduled` → `event` is the semantic pairing and it is what makes the
 * declared `event` feed type reachable at all. Both branches of that producer
 * show by default: a not-yet-held meeting is `scheduled` → `event`, because an
 * upcoming meeting is the part of a timeline you still act on; a held one is
 * `completed` → `task`, and shows because it is a LOGGED INTERACTION, a `task`
 * item that points at the record it was logged as (objectui#12228, see
 * {@link isLoggedInteraction}). Until objectui#12228 the held branch was hidden
 * unless `showCompleted`.
 *
 * ## The vocabulary is OPEN — ruled. Do NOT restore set-equality.
 *
 * Maintainer ruling of 2026-08-24 (objectstack `88b9d749a`), **direction 4**:
 * `sys_activity.type` is AUTHOR-EXTENSIBLE. The declared select options are the
 * platform's BUILT-IN set, not the column's domain, and the two facts above are
 * why — readonly fields are never validated on write, and ADR-0052 §5b.2
 * forwards an author's `activityMilestones[].type` into the column verbatim.
 *
 * So the relation this table stands in is a SUPERSET, in one direction only:
 *
 *  - **map ⊇ built-ins** — every value the platform declares has an entry here,
 *    either a feed type or a deliberate `undefined` exclusion. A new built-in
 *    with no entry is a gap, and objectui#5969's pin turns red for it.
 *  - **NOT built-ins ⊇ map**, and NOT set-equality in either spelling. An
 *    author-extended value legitimately exists outside the declaration, so a
 *    pin that required the two sets to match would be false by construction.
 *
 * ⛔ A reader who finds no equality check here is looking at a DECISION, not an
 * omission: objectui#5840 removed the old set-equality pin on purpose, because
 * pinning to the closed declaration meant dropping stored rows, and
 * objectui#5969 replaced it with the two-directional pin under this ruling.
 *
 * (`scheduled` — the value #5840 was about — has since been declared upstream
 * by objectstack#11522, superseding objectstack#11424. That is precisely the
 * drift a hand-maintained equality pin cannot survive, and the reason the pin
 * is a superset assertion plus a fallback rather than a census of two groups.)
 *
 * A value outside this table is NO LONGER DROPPED: it renders through
 * {@link UNMAPPED_ACTIVITY_FEED_TYPE}. See {@link activityRowToFeedItem}.
 */
export const ACTIVITY_TYPE_TO_FEED_TYPE: Readonly<Record<string, FeedItemType | undefined>> = {
  created: 'field_change',
  updated: 'field_change',
  deleted: 'field_change',
  assigned: 'field_change',
  shared: 'field_change',
  system: 'system',
  completed: 'task',
  scheduled: 'event',
  // objectstack#28737 — the types the stream draws no entry for are ONE
  // definition with the record page payload's `timeline` count, which leaves
  // the same ones out: `commented`, `mentioned`, `login`, `logout`.
  ...Object.fromEntries(RECORD_TIMELINE_UNDRAWN_ACTIVITY_TYPES.map((type) => [type, undefined])),
};

/**
 * The presentation an `sys_activity.type` value outside
 * {@link ACTIVITY_TYPE_TO_FEED_TYPE} renders through.
 *
 * The second half of the direction-4 ruling (2026-08-24, objectstack `88b9d749a`): if
 * the column is author-extensible, then a value this map has never heard of is
 * REAL RECORD ACTIVITY that an author extended the platform with — not a
 * mistake — and dropping it is the objectui#5840 failure mode reappearing for
 * every author who ever writes one. Stored, queryable, invisible.
 *
 * `system` is the generic bucket rather than a new feed type because
 * `FeedItemType` is a CLOSED spec enum owned by `@objectstack/spec` — minting a
 * kind for "we don't know" is a platform change, not this block's.
 *
 * ⚠️ This is a FLOOR under the map, never a substitute for it. objectui#5840
 * rejected a catch-all *offered as the fix* — an unmeasured type rendering as
 * `system` is not the same data as a type someone read and mapped. What makes
 * the catch-all safe here is that it does not stand alone: the superset pin
 * above forces every built-in to keep its OWN presentation, so the fallback can
 * only ever receive values nobody has ruled on yet, and the diagnostic below
 * names each one so somebody can.
 */
export const UNMAPPED_ACTIVITY_FEED_TYPE: FeedItemType = 'system';

/**
 * The `metadata.kind` value plugin-audit stamps on a `sys_activity` row that a
 * declared `activityMilestones` entry fired (objectui#12106, writer half
 * objectstack#22771).
 *
 * ADR-0052 §5 keeps `type` domain-neutral and puts a row's domain kind in
 * `metadata.kind`. A fired milestone keeps the `type` its declaration names,
 * so "Case resolved" declared with `type: 'completed'` arrives as a
 * `completed` row, and only this marker tells it from a finished task. The
 * writer's own name for the value is `ACTIVITY_MILESTONE_KIND`
 * (`@objectstack/plugin-audit`, `activity-field-redaction.ts`). That package is
 * a server plugin this UI package does not depend on, so the value is restated
 * here and pinned by the tests.
 */
const ACTIVITY_MILESTONE_KIND = 'milestone';

/**
 * The feed type a milestone row renders as when its `type` would otherwise land
 * on a feed type `showCompleted` hides (objectui#12106).
 *
 * Today that is a `completed` row that a milestone fired, such as "Case
 * resolved", or a task's own "Task completed" on that task's page. Triage
 * ruled route B: a milestone is not a completed activity, so it shows whatever
 * `showCompleted` says. `showCompleted` keeps its spec meaning ("Include
 * completed activities") for every row without the marker.
 *
 * `system`, not `task` with an exemption, because every other reader of the
 * feed type then stays right with no new member on `FeedItem`:
 *
 *  - `filterMode: 'tasks_only'` and `types: ['task']` keep meaning tasks. A
 *    case milestone is not one.
 *  - {@link COMPLETED_FEED_TYPES} stays exact: `task` is still produced only by
 *    completed activities.
 *  - The icon and colour are the ones every other author-typed milestone
 *    already gets (`escalated` reaches `system` through
 *    {@link UNMAPPED_ACTIVITY_FEED_TYPE}), and the ones app-shell's
 *    `ActivityItem` surface gives `completed`.
 *  - A host feed arrives already mapped, so the rule needs nothing carried
 *    past this module.
 */
export const MILESTONE_ACTIVITY_FEED_TYPE: FeedItemType = 'system';

/**
 * The three values that make a `sys_activity` row an APPROVAL STEP
 * (objectstack#35723): plugin-approvals writes one per step it records —
 * submitted, approved, rejected, recalled — about the record the request
 * governs.
 *
 * The row follows ADR-0052 §5: `type` stays the domain-neutral `system`, the
 * domain kind rides in `metadata.kind`, and `source_object` points at the
 * request. The writer's names are `APPROVAL_ACTIVITY_TYPE`,
 * `APPROVAL_ACTIVITY_KIND` and `APPROVAL_ACTIVITY_SOURCE_OBJECT`
 * (`@objectstack/plugin-approvals`, `approval-activity-feed.ts`). That package is
 * a server plugin this UI package does not depend on, so the values are
 * restated here and pinned by the tests, as {@link ACTIVITY_MILESTONE_KIND} is.
 *
 * All three are read, not the kind alone. `system` is a type only the platform
 * may write (the app activity door refuses it), so an app's own entry cannot
 * draw as an approval step; and the request pointer is what plugin-approvals'
 * read gate on `sys_activity` keys on, so a row drawn as an approval step is
 * exactly a row served only to the users who can read the record's approvals.
 */
const APPROVAL_ACTIVITY_TYPE = 'system';
const APPROVAL_ACTIVITY_KIND = 'approval';
const APPROVAL_ACTIVITY_SOURCE_OBJECT = 'sys_approval_request';

/**
 * The feed type an approval step renders as (objectstack#35723): the stream's
 * one-line approval entry, whose 「看审批」 opens the record's approvals.
 */
export const APPROVAL_ACTIVITY_FEED_TYPE: FeedItemType = 'approval';

/**
 * Feed kinds an ObjectUI surface produces WITHOUT going through
 * {@link ACTIVITY_TYPE_TO_FEED_TYPE}.
 *
 * Exactly one today: `comment`, built from `sys_comment` rows by app-shell's
 * `RecordDetailView` (the `sys_comment` read, and the two optimistic rows the
 * composer writes) and handed to this block through `DiscussionContext`. It
 * cannot be derived here — app-shell depends on this package, not the other way
 * round — so it is DECLARED, and `feedTypeProducerCensus-5877.test.ts` re-runs
 * the census over the repository so the declaration cannot go stale silently.
 *
 * ## Census, and the pathspec it was taken over (objectui#5877)
 *
 * Every `.ts` / `.tsx` file in the repository that is not a test, at every top
 * level (`packages/`, `apps/`, `examples/`, `scripts/`, `e2e/`), narrowed to the
 * files that mention `FeedItem` at all — you cannot construct one without
 * naming the type — then read for `FeedItemType` literals. 1622 files scanned,
 * 13 mention `FeedItem`, one produces a kind off this map. A census is only as
 * wide as its pathspec, so the pathspec is stated rather than implied, and the
 * test above holds it.
 *
 * ⛔ NOT counted, deliberately: app-shell's `sharedUserFeeds.ts` /
 * `activityItemType.ts` read the same `sys_activity` rows but produce
 * `ActivityItemType` (`create` / `update` / `delete` / `comment` / `system`), a
 * DIFFERENT five-value vocabulary that is not a projection of this one in either
 * direction (objectui#6730 records why converging them costs rows). A row it
 * turns into an `ActivityItem` never becomes a `FeedItem`, so it produces
 * nothing for this feed. `ActivityEntry` in `@object-ui/types` is a third
 * vocabulary again, and has no producer at all.
 *
 * ⚠️ Also NOT counted, and the reason the diagnostic below names it: a HOST can
 * hand this block a feed of its own (`items` on the node, or a
 * `DiscussionContext` it mounts itself). Those items are produced outside this
 * repository, so no census taken here can bound their kinds.
 */
export const FEED_TYPES_PRODUCED_OFF_MAP: readonly FeedItemType[] = ['comment'];

/**
 * Feed kinds this repository has decided NOT to adopt — as opposed to kinds
 * nothing happens to produce.
 *
 * The distinction matters more than the diagnostic that uses it. Reporting a
 * decision as a defect is how a warning channel gets trained out of an author's
 * attention, and these three are decisions: `created` / `deleted` / `shared`
 * rows are mapped to `field_change` ON PURPOSE, because `RecordDetailView` and
 * this block must agree about what a `created` row IS before either can move to
 * the richer kind. Adopting them is a change to that shared map, not to this
 * block. The reasoning is written out at {@link ACTIVITY_TYPE_TO_FEED_TYPE}.
 *
 * ⚠️ This list is a TRANSCRIPTION of that prose, not a derivation, and there is
 * no way to make it one: the decision exists as a comment, and a comment is not
 * machine-readable. Two consequences, both load-bearing:
 *
 *  1. it is only as true as the prose it was copied from, so it is edited
 *     together with that prose and never on its own;
 *  2. a kind that is NOT on this list is not thereby known to be an oversight.
 *     It is only known to have no producer. Whether somebody decided against it
 *     and did not write it down is not recorded anywhere this code can read, and
 *     the message below says so rather than guessing.
 *
 * ⛔ Do not extend it by inference. A kind belongs here when a decision about it
 * is written down, not when its absence looks deliberate.
 */
export const DELIBERATELY_UNADOPTED_FEED_TYPES: readonly FeedItemType[] = [
  'record_create',
  'record_delete',
  'sharing',
];

/**
 * Every feed kind some ObjectUI surface can put on a record feed.
 *
 * DERIVED from the producers themselves — the map's range, its fallback, and
 * the declared off-map producer above — never a second hand-written list of
 * kinds. Giving an unproduced kind a producer (one new entry in
 * {@link ACTIVITY_TYPE_TO_FEED_TYPE}) therefore retires its diagnostic in the
 * same edit, with nothing else to remember. A hand-kept copy would not, and
 * that copy is exactly what this file's header records the cost of.
 */
export const PRODUCED_FEED_TYPES: ReadonlySet<FeedItemType> = new Set<FeedItemType>([
  ...Object.values(ACTIVITY_TYPE_TO_FEED_TYPE).filter((v): v is FeedItemType => Boolean(v)),
  UNMAPPED_ACTIVITY_FEED_TYPE,
  MILESTONE_ACTIVITY_FEED_TYPE,
  APPROVAL_ACTIVITY_FEED_TYPE,
  ...FEED_TYPES_PRODUCED_OFF_MAP,
]);

/**
 * The feed types a COMPLETED activity produces.
 *
 * `showCompleted` (spec default `false`) is stated over feed types rather than
 * over `sys_activity.type` so that one rule covers both paths — the block's own
 * read AND a feed a host hands it, which arrives already mapped. It is exact
 * today because `completed` is the only activity type that means "this
 * finished" and the only one that maps to `task` (see
 * {@link ACTIVITY_TYPE_TO_FEED_TYPE}, pinned in the tests). A future producer
 * that emits OPEN tasks makes this coarse, and would need a completion marker
 * on `FeedItem` before `showCompleted` could stay honest.
 *
 * A `completed` row that a milestone fired never reaches these types: the
 * mapper sends it to {@link MILESTONE_ACTIVITY_FEED_TYPE} (objectui#12106).
 * A `completed` row that is a logged interaction does reach them, and stays
 * `task`; `showCompleted` does not hide it ({@link isLoggedInteraction},
 * objectui#12228).
 */
const COMPLETED_FEED_TYPES = new Set<string>(['task']);

/**
 * Whether a feed item is a LOGGED INTERACTION — a call, meeting or email
 * logged on the record — rather than a finished task (objectui#12228).
 *
 * The test is the ADR-0052 ActivityPointer: the item names the rich record it
 * was derived from, `sourceObject` with a `sourceId`. That is the same reading
 * `RecordActivityTimeline` gives its "View source" drill link, so an item this
 * exempts from `showCompleted` is exactly an item the timeline links to its
 * source record.
 *
 * ## Why the pointer, read off the row's own fields
 *
 * Measured on the three producers, HotCRM's `log_call` / `log_meeting` (its
 * activity-action factory) and `send_email`. Each one writes the rich record
 * first, then one `sys_activity` row with `type: 'completed'`,
 * `source_object` / `source_id` naming that record (`crm_event` for a call or
 * meeting, `sys_email` for an email) and a `metadata.kind` of `call`,
 * `meeting` or `email`. The producer calls that row "the unified-timeline
 * pointer". The platform declares the pair on `sys_activity` (plugin-audit:
 * "Object name of the rich source entity this activity was derived from …
 * Null when the activity is about the target record itself"), the read side
 * serves it as written, and {@link activityRowToFeedItem} already carries it
 * onto `FeedItem`, so a host feed that maps its rows through that function
 * carries it too. No new member on `FeedItem` and no second map.
 *
 * `sys_activity` has no channel or sub-type column, and nothing on a row says
 * "this is a to-do". The platform's own CRUD mirror never sets the pointer, and
 * the only `completed` rows it writes are milestones, which the mapper already
 * moves off `task`. So a `completed` row WITHOUT a pointer, which is a finished
 * task or a milestone row from a runtime before the marker, stays hidden under
 * `showCompleted`'s default.
 *
 * ## What it deliberately does not read
 *
 *  - ⛔ Not `metadata.kind`. ADR-0052 §5 keeps `type` domain-neutral and puts
 *    one vertical's words (`call`, `meeting`, `email`) in `metadata.kind`, an
 *    open vocabulary every domain writes its own words into. Recognising a
 *    logged interaction by kind would be a list of one app's words in a
 *    renderer, and `metadata` does not survive onto `FeedItem`, so a host feed
 *    could not be judged by it.
 *  - ⛔ Not a different feed type (the objectui#12106 milestone shape). A
 *    logged interaction IS listed as a task by authored pages:
 *    `types: ['task']` with `showCompleted: true` is how HotCRM's lead page
 *    shows its calls, and `filterMode: 'tasks_only'` selects them. Moving the
 *    item off `task` would empty those pages.
 *
 * ⚠️ The boundary: a producer that writes a finished to-do AS a pointer to the
 * to-do record would show by default too. No producer measured for this card
 * does: the platform mirror writes no pointer, and HotCRM's only `sys_activity`
 * writers are the three interaction actions above.
 */
function isLoggedInteraction(item: FeedItem): boolean {
  return Boolean(item.sourceObject) && item.sourceId != null;
}

/**
 * A `sys_activity` row's domain kind, `metadata.kind` (ADR-0052 §5), or
 * `undefined` when the row carries none. The milestone marker
 * (objectui#12106) is the kind `'milestone'`; since objectstack#25959 the
 * timeline's fold reads the kind too.
 *
 * `metadata` is a `textarea` column, declared as "JSON-serialized additional
 * context". plugin-audit writes it with `safeStringify`, the read-side
 * redaction re-serialises it, and the writer's own test reads the served row
 * with `JSON.parse(r.metadata)`. So the kind is read from that JSON string
 * and from nothing else. ⛔ Not from an already-parsed object: no served row
 * carries one, and reading both would be a second dialect (AGENTS.md #0.1).
 * Only `kind` is read: the recorded `old` / `new` values in the same JSON are
 * never looked at here.
 *
 * Every other value is "no kind": an absent or non-string `metadata`, a
 * string that is not a JSON object, or a `kind` that is not a non-empty
 * string. An app may write its own kind, such as `'email'`, and a row that is
 * not a milestone keeps today's reading. That includes every row a runtime
 * from before objectstack#22771 serves, and every row the redaction served
 * without the kind because the reader is not served a field the milestone
 * watches.
 */
function activityKindOf(row: SysActivityRow): string | undefined {
  const raw = row?.metadata;
  if (typeof raw !== 'string') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  const kind = (parsed as { kind?: unknown }).kind;
  return typeof kind === 'string' && kind ? kind : undefined;
}

/**
 * `sys_activity.actor_id` as an id, or `null` when the row names no user
 * (objectstack#25959). A read that passes `$expand: ['actor_id']` gets the
 * user's record in place of the id, so the id is that record's `id`; a row
 * whose actor the engine kept as the bare id answers that id.
 */
function activityActorId(row: SysActivityRow): string | number | null {
  const actor = row?.actor_id;
  if (actor && typeof actor === 'object') {
    const id = (actor as { id?: unknown }).id;
    return typeof id === 'string' || typeof id === 'number' ? id : null;
  }
  return typeof actor === 'string' || typeof actor === 'number' ? actor : null;
}

/**
 * `sys_activity.changed_fields`, the field names the recorded change touched
 * (objectstack#25959), or `undefined` when the row does not carry the column.
 *
 * It is a `tags` column, served as an array of machine names and already
 * narrowed to the fields this reader may see (plugin-audit's
 * `activity-changed-fields.ts`). `null` there means the row is not stamped
 * yet, which is not the same answer as `[]`, so it is not carried either.
 */
function activityChangedFields(row: SysActivityRow): string[] | undefined {
  const raw = row?.changed_fields;
  if (!Array.isArray(raw)) return undefined;
  return raw.filter((f): f is string => typeof f === 'string' && f.length > 0);
}

/**
 * One changed field of an activity row (objectstack#36290): a
 * {@link FieldChangeEntry} as the served change code gives it, plus the option
 * each side matched. The timeline words each side from these facts in the
 * reader's language: the option by the field's option label, a yes/no
 * (`oldValue` / `newValue` a boolean, no display text) by the pack's word, and
 * an empty side (`null`, no display text) by the pack's word for empty.
 * Package-local hand-off: written by {@link activityFieldChangesOf}, read by
 * `RecordActivityTimeline`, never authored.
 */
export interface ActivityFieldChange extends FieldChangeEntry {
  oldOption?: string;
  newOption?: string;
}

/**
 * How plugin-audit writes an empty side of a change into the change code: the
 * writer's `summaryValueOf` renders a null, undefined or `''` value as this
 * text (`packages/plugins/plugin-audit/src/audit-writers.ts`), and the code
 * carries no other mark for it.
 */
const WRITER_EMPTY_VALUE_TEXT = '∅';

/** One side of a served change: `{ text, option?, boolean? }`, or `null` when it is not that shape. */
function servedChangeSide(value: unknown): { value: unknown; display?: string; option?: string } | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const { text, option, boolean } = value as { text?: unknown; option?: unknown; boolean?: unknown };
  if (typeof text !== 'string') return null;
  if (option !== undefined && typeof option !== 'string') return null;
  if (boolean !== undefined && typeof boolean !== 'boolean') return null;
  if (typeof option === 'string') return { value: option, display: text, option };
  if (typeof boolean === 'boolean') return { value: boolean };
  if (text === '' || text === WRITER_EMPTY_VALUE_TEXT) return { value: null };
  return { value: text, display: text };
}

/**
 * The changed fields of a `sys_activity` row, one entry per field, from the
 * field-change code plugin-audit serves in `metadata.summary_message`
 * (`{ key: 'fieldChanges', object, changes: [{ field, from, to }] }`), or
 * `undefined` when the row carries none.
 *
 * The server narrows that code to the reader before it is served
 * (objectstack#36290, plugin-audit `activity-field-redaction.ts`): a change of
 * a field the reader may not read is dropped, and a reference field's change
 * is kept only for a reader served the referenced record's title. So this
 * reads the changes it is handed and adds none; the record page draws one line
 * for each of them. A reference side's text is the record's title the writer
 * read, and an option side names the option it matched.
 *
 * Read from the `metadata` JSON string only, as {@link activityKindOf} reads
 * the kind. A code this version cannot read whole (any change not of the
 * shape above) gives `undefined`, and the row draws its summary as before.
 */
export function activityFieldChangesOf(row: SysActivityRow): ActivityFieldChange[] | undefined {
  const raw = row?.metadata;
  if (typeof raw !== 'string') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;
  const code = (parsed as { summary_message?: unknown }).summary_message;
  if (typeof code !== 'object' || code === null || Array.isArray(code)) return undefined;
  const { key, changes } = code as { key?: unknown; changes?: unknown };
  if (key !== 'fieldChanges' || !Array.isArray(changes) || changes.length === 0) return undefined;
  const out: ActivityFieldChange[] = [];
  for (const change of changes) {
    if (typeof change !== 'object' || change === null) return undefined;
    const { field, from, to } = change as { field?: unknown; from?: unknown; to?: unknown };
    const before = servedChangeSide(from);
    const after = servedChangeSide(to);
    if (typeof field !== 'string' || !field || !before || !after) return undefined;
    out.push({
      field,
      oldValue: before.value,
      newValue: after.value,
      ...(before.display !== undefined ? { oldDisplayValue: before.display } : {}),
      ...(after.display !== undefined ? { newDisplayValue: after.display } : {}),
      ...(before.option !== undefined ? { oldOption: before.option } : {}),
      ...(after.option !== undefined ? { newOption: after.option } : {}),
    });
  }
  return out;
}

/**
 * A feed item of a move to another company: the change with both sides by id.
 * Package-local hand-off, written by {@link activityRowToFeedItem} and named by
 * `RecordActivityTimeline`, never authored.
 */
export interface CompanyChangeFact {
  companyChange?: FieldChangeEntry;
}

/** A row as `sys_activity` returns it. Loose on purpose: the block reads a
 *  system table it does not own, and an unknown column is not an error. */
export interface SysActivityRow {
  id?: string | number;
  type?: string;
  summary?: string | null;
  timestamp?: string | null;
  created_at?: string | null;
  actor_name?: string | null;
  actor_avatar_url?: string | null;
  source_object?: string | null;
  source_id?: string | number | null;
  [k: string]: unknown;
}

/**
 * Warn ONCE per distinct key on a channel, never again for a key already named.
 *
 * One plumbing for both diagnostics in this file rather than two conventions.
 * A page re-runs its filter on every state change and re-maps its rows on every
 * fetch, but an authoring mistake is ONE mistake however many times React runs
 * the pipeline — so the dedupe key is the offending value, not the call.
 *
 * Each channel keeps its OWN bucket because the two vocabularies overlap:
 * `crm_task` is a plausible unmapped `sys_activity.type` AND a plausible
 * unrecognised `types` entry (it is an object name, and naming an object where
 * a feed kind belongs is exactly how objectui#5841 was found). One channel
 * having spoken must not silence the other.
 *
 * The message is built from the keys that were actually fresh, so a list whose
 * second render adds one new typo names that typo rather than repeating a
 * warning the author has already read.
 *
 * ## Scoped per BLOCK on the authored channels (objectui#9557)
 *
 * The `filterMode` / `types` diagnostics report a value an author wrote on ONE
 * block, and three blocks run this pipeline: `record:activity` reads the
 * members off its own node, and `record:chatter` / `record:discussion` read
 * them off their nested `feed` (`RecordChatterProps.feed` is
 * `RecordActivityProps`). So those channels pass the calling block's name as
 * `scope`: the message is prefixed with it, and the dedupe key is the pair
 * (block, value) rather than the value alone. The same bad value on two block
 * kinds is two authoring mistakes with two authors to tell — keyed on the value
 * alone, the second block was never reported, and the first was reported under
 * whichever name this file hard-coded. The same block with the same value is
 * still ONE mistake and still warns once.
 *
 * The pair is joined with `JSON.stringify` so no block name and value can
 * collide with another pair by concatenation.
 */
function warnOnce(
  bucket: Set<string>,
  scope: string,
  keys: readonly string[],
  build: (fresh: readonly string[]) => string,
): void {
  const fresh = keys.filter((k) => !bucket.has(JSON.stringify([scope, k])));
  if (fresh.length === 0) return;
  for (const k of fresh) bucket.add(JSON.stringify([scope, k]));
  console.warn(build(fresh));
}

/** Authored `types` values already named as unrecognised. See {@link warnOnce}. */
const warnedUnrecognisedFeedTypes = new Set<string>();

/** Test seam: forget which `types` entries have already been named. */
export function resetUnrecognisedFeedTypeWarnings(): void {
  warnedUnrecognisedFeedTypes.clear();
}

/** Authored `types` values already named as unproduced. See {@link warnOnce}. */
const warnedUnproducedFeedTypes = new Set<string>();

/** Test seam: forget which unproduced `types` entries have already been named. */
export function resetUnproducedFeedTypeWarnings(): void {
  warnedUnproducedFeedTypes.clear();
}

/** Authored `filterMode` values already named as unrecognised. See {@link warnOnce}. */
const warnedUnrecognisedFilterModes = new Set<string>();

/** Test seam: forget which `filterMode` values have already been named. */
export function resetUnrecognisedFilterModeWarnings(): void {
  warnedUnrecognisedFilterModes.clear();
}

/**
 * Coerce an authored `filterMode` to a value the timeline understands.
 *
 * Unknown values fall back to `'all'` rather than being passed through: a
 * `<Select>` handed a value with no matching item renders blank and the
 * dropdown reads as broken. Same posture as objectui#3151 — an unrecognised
 * filter token is skipped, never turned into a filter that can't match.
 *
 * ## Why that fallback needs a diagnostic (objectui#5891)
 *
 * `'all'` is the WIDEST of the four declared modes — `filterItems` in
 * `RecordActivityTimeline` narrows to ONE feed type for each of the other three
 * and returns the feed untouched for `'all'` — so every unrecognised value
 * lands on the one option that shows the author MORE than they asked for. A
 * near-miss like `comments-only` or `commentsOnly` therefore opens the panel on
 * the unfiltered stream, and the tell is a PLAUSIBLE result (a populated
 * timeline) rather than an empty one that gets investigated. That is the same
 * shape objectui#5841 removed from the sibling `types` sanitiser.
 *
 * The ruling on this card (triage, 2026-08-25) is that the defect is the
 * INVISIBILITY, not the fallback: `filterMode` seeds a control the user can
 * change, and there is no defensible narrower default to fall back to instead.
 * So nothing that renders changes here — what changes is that the fold is now
 * SAID OUT LOUD, once per distinct offending value on each block (see
 * {@link warnOnce}).
 *
 * `block` is the registered name of the block the value was authored on
 * (`record:activity`, `record:chatter`, `record:discussion`). It is REQUIRED,
 * not defaulted: the message is addressed to that block's author, and a default
 * would hand every caller that forgot it some other block's name — the defect
 * objectui#9557 removed.
 *
 * Absent (`undefined` / `null`) is silent: no `filterMode` was authored, which
 * is not a mistake, and a warning about a decision teaches authors to ignore
 * the channel. Only a value the author actually wrote is reported.
 *
 * The declared modes named in the message are read from `@objectstack/spec`'s
 * `FeedFilterMode` at runtime, never re-typed here — see the file header for
 * what a hand copy of a spec enum cost.
 */
export function normalizeFilterMode(value: unknown, block: string): FeedFilterMode {
  if (typeof value === 'string' && FILTER_MODE_VALUES.includes(value)) {
    return value as FeedFilterMode;
  }

  // Absent means no `filterMode` was authored — not a mistake, nothing to report.
  // Anything else is a value the author wrote and this block cannot honour.
  if (value !== undefined && value !== null) {
    const shown = typeof value === 'string' ? `"${value}"` : typeof value;
    const key = typeof value === 'string' ? value : `non-string ${shown}`;
    warnOnce(warnedUnrecognisedFilterModes, block, [key], () =>
      `[${block}] ignoring an unrecognised \`filterMode\` (${shown}) and opening `
        + 'on "all" instead — the WIDEST mode, which shows EVERY activity rather than the '
        + 'slice that was asked for. No declared filter mode matches it. The fallback is '
        + 'kept rather than passing the value through because a dropdown handed a value '
        + 'with no matching item renders blank (objectui#3151), so this is a diagnostic, '
        + 'not a refusal. Declared filter modes: '
        + `${FILTER_MODE_VALUES.join(', ')}.`);
  }

  return 'all';
}

/**
 * Say out loud that an authored `types` entry selects a kind nothing produces.
 *
 * ## The failure being repaired (objectui#5877)
 *
 * `types: ['call']` parses, typechecks, builds, and renders a permanently
 * EMPTY tab with nothing said anywhere. Every entry is a declared member of the
 * spec's `FeedItemType`, so the sibling diagnostic above has nothing to report
 * — and the author, or the AI writing the metadata, reads the result as a
 * working feature that happens to have no data yet. That is the silent-inert
 * class: a declared surface enforced by nothing.
 *
 * ⛔ It is NOT a refusal. The entry is honoured exactly as authored, the same as
 * every other declared kind; nothing that renders changes. What changes is that
 * the emptiness is now diagnosable.
 *
 * ## Three populations, not two — and the message keeps them apart
 *
 * A kind with no producer can be either of two very different things, and
 * lumping the second into the third is worse than saying nothing at all,
 * because it teaches authors that this channel reports non-problems:
 *
 *  - PRODUCED ({@link PRODUCED_FEED_TYPES}) — silent. Nothing to report.
 *  - DELIBERATELY UNADOPTED ({@link DELIBERATELY_UNADOPTED_FEED_TYPES}) —
 *    reported as a decision with its reason, never as a defect.
 *  - NO PRODUCER, no recorded decision — reported as exactly that, and the
 *    message stops there rather than calling it a gap. Whether somebody ruled
 *    against the kind and left no note is not knowable from here.
 *
 * ## What this diagnostic cannot see, stated in the message itself
 *
 * The census is over THIS repository's producers. A host that supplies the feed
 * (`items` on the node, or its own `DiscussionContext`) produces kinds no census
 * taken here can bound, so the message names that exception instead of
 * pretending the list is exhaustive.
 *
 * It is also repo-wide rather than per-path: `comment` counts as produced
 * because `RecordDetailView` produces it, even though a bare self-fetching block
 * with no host cannot (`commented` maps to `undefined` — a deliberate exclusion,
 * see {@link ACTIVITY_TYPE_TO_FEED_TYPE}). Reporting per-path would need the
 * feed's source, which this pure sanitiser does not have.
 *
 * Deduped per distinct kind on its OWN channel — one authoring mistake is one
 * mistake however many times React re-runs the filter, and the unrecognised
 * channel must not silence this one (see {@link warnOnce}).
 */
function warnUnproducedFeedTypes(kinds: readonly FeedItemType[], block: string): void {
  const unproduced = kinds.filter((k) => !PRODUCED_FEED_TYPES.has(k));
  if (unproduced.length === 0) return;

  warnOnce(warnedUnproducedFeedTypes, block, unproduced, (fresh) => {
    const quoted = (list: readonly string[]) => list.map((t) => `"${t}"`).join(', ');
    const unadopted = fresh.filter((t) => DELIBERATELY_UNADOPTED_FEED_TYPES.includes(t as FeedItemType));
    const noProducer = fresh.filter((t) => !DELIBERATELY_UNADOPTED_FEED_TYPES.includes(t as FeedItemType));

    let message =
      `[${block}] \`types\` names ${fresh.length} declared feed item `
      + `type${fresh.length === 1 ? '' : 's'} that NO ObjectUI producer emits, so `
      + `${fresh.length === 1 ? 'it selects' : 'they select'} nothing: `
      + `${quoted(fresh)}. The entr${fresh.length === 1 ? 'y is' : 'ies are'} honoured as `
      + 'authored — nothing is dropped or widened — but a timeline filtered to '
      + `${fresh.length === 1 ? 'it' : 'them'} alone renders permanently empty, which is `
      + 'the thing that used to happen with no diagnostic at all.';

    if (unadopted.length > 0) {
      message +=
        ` DELIBERATELY NOT ADOPTED, a decision rather than a gap: ${quoted(unadopted)} — `
        + '`created` / `deleted` / `shared` activity is mapped to `field_change` on '
        + 'purpose, because the record page and this block have to agree about what a '
        + '`created` row IS before either can move to the richer kind. Adopting them is '
        + 'a change to that shared map (ACTIVITY_TYPE_TO_FEED_TYPE, @object-ui/plugin-detail), '
        + 'not to one block.';
    }

    if (noProducer.length > 0) {
      message +=
        ` NO PRODUCER on any ObjectUI surface: ${quoted(noProducer)} — @objectstack/spec `
        + 'declares the kind and nothing here emits it. Whether that is a gap or a '
        + 'decision nobody wrote down is not recorded anywhere this diagnostic can read, '
        + 'so it reports the measurement and stops there.';
    }

    message +=
      ` Feed item types ObjectUI produces today: ${[...PRODUCED_FEED_TYPES].sort().join(', ')}. `
      + 'If your HOST supplies the feed — `items` on the node, or a DiscussionContext it '
      + 'mounts — it may produce kinds this census cannot see, and this warning does not '
      + 'apply to them.';

    return message;
  });
}

/**
 * Sanitise an authored `types` allow-list. Narrowing or refusal, never widening.
 *
 * Three distinct authored intents used to collapse into one rendering
 * (objectui#5841). They are three again:
 *
 * | authored                      | returns     | rendered                       |
 * | ----------------------------- | ----------- | ------------------------------ |
 * | absent (`undefined`/`null`)   | `undefined` | every kind — no filter authored |
 * | `[]`                          | `[]`        | nothing — the author said "no kinds" |
 * | `['crm_task']` (none known)   | `[]`        | nothing, plus one diagnostic   |
 * | `['task', 'crm_task']`        | `['task']`  | the recognised members, plus one diagnostic |
 * | `['call']` (no producer)      | `['call']`  | nothing, plus one diagnostic — the kind is declared and honoured, but nothing emits it (objectui#5877) |
 *
 * `undefined` now means "no `types` key was authored" and ONLY that. It used to
 * mean that OR "everything you authored was dropped", and {@link applyFeedConfig}
 * reads it as "apply no filter" — so a single typo served the author every
 * activity on the record with nothing said anywhere, and the tell was a
 * PLAUSIBLE result (a populated timeline) rather than an empty one that gets
 * investigated. That is the principle this function now holds: a sanitiser may
 * narrow an author's request or refuse it, but it must never silently widen it,
 * because widening turns a typo into "show the user everything" — the one
 * outcome no author asked for.
 *
 * `[]` is honoured rather than reinterpreted, and silently: rendering every kind
 * is the maximally wrong answer to "no kinds", and there is nothing to report
 * about a request that was carried out exactly.
 *
 * Membership is read from `@objectstack/spec`'s `FeedItemType` at runtime, never
 * re-typed here — see the file header for what a hand copy of a spec enum cost.
 *
 * NOT pure, on TWO independent channels (see {@link warnOnce}) — the failure
 * being repaired is invisibility in both cases, so the diagnostics are the other
 * half of the fix rather than a nicety:
 *
 *  - an entry it cannot recognise logs once (no declared kind matches it);
 *  - a RECOGNISED entry that no producer emits logs once as well, on its own
 *    channel — see {@link warnUnproducedFeedTypes}. That one changes nothing
 *    about the return value: the kind is declared, so it is kept and honoured.
 *
 * Both channels name, and dedupe per, the REQUIRED `block` the list was
 * authored on — see {@link normalizeFilterMode} for why it has no default.
 */
export function normalizeFeedTypes(value: unknown, block: string): FeedItemType[] | undefined {
  // The only shape that means "no filter": the author never wrote the key.
  if (value === undefined || value === null) return undefined;

  // Authored, but not a list of kinds at all (`types: 'task'` — brackets
  // dropped). Refused for the same reason an all-unrecognised list is: a filter
  // that cannot be read is not a request to REMOVE the filter.
  if (!Array.isArray(value)) {
    const shown = typeof value === 'string' ? `"${value}"` : typeof value;
    warnOnce(warnedUnrecognisedFeedTypes, block, [`non-array ${shown}`], () =>
      `[${block}] ignoring an authored \`types\` that is not an array (${shown}). `
        + '`types` must be a LIST of feed item types. The timeline renders empty rather '
        + 'than falling back to every kind, because a filter that cannot be read is not a '
        + 'request to remove the filter. Declared feed item types: '
        + `${FEED_ITEM_TYPE_VALUES.join(', ')}.`);
    return [];
  }

  const kept: FeedItemType[] = [];
  const unrecognised: string[] = [];
  for (const entry of value) {
    if (typeof entry === 'string' && FEED_ITEM_TYPE_VALUES.includes(entry)) {
      kept.push(entry as FeedItemType);
    } else {
      unrecognised.push(typeof entry === 'string' ? entry : String(entry));
    }
  }

  if (unrecognised.length > 0) {
    warnOnce(warnedUnrecognisedFeedTypes, block, unrecognised, (fresh) =>
      `[${block}] ignoring ${fresh.length} unrecognised \`types\` `
        + `entr${fresh.length === 1 ? 'y' : 'ies'}: ${fresh.map((t) => `"${t}"`).join(', ')}. `
        + 'No declared feed item type matches, so they select nothing; only the recognised '
        + 'entries narrow the timeline, and a list with NO recognised entry renders an '
        + 'EMPTY timeline rather than every kind. Declared feed item types: '
        + `${FEED_ITEM_TYPE_VALUES.join(', ')}.`);
  }

  // Second channel, over the entries that WERE recognised: a declared kind that
  // no producer emits is honoured exactly, and says so (objectui#5877).
  warnUnproducedFeedTypes(kept, block);

  return kept;
}

/**
 * Whether a feed whose authored `types` is `value` can show a comment
 * (objectstack#34371): no `types` authored, or an allow-list that names
 * `comment`, through the same {@link normalizeFeedTypes} reading
 * {@link applyFeedConfig} filters by — so the answer and the rows cannot
 * disagree.
 *
 * A block for which this is `false` offers no comment composer and no
 * Comments-only filter: a comment posted there is stored and then filtered out
 * of the very feed it was posted to, which reads to the member as a lost post.
 */
export function feedTypesAdmitComments(value: unknown, block: string): boolean {
  const types = normalizeFeedTypes(value, block);
  return types === undefined || types.includes('comment');
}

/** Blocks already told that their `types` withholds the composer. See {@link warnOnce}. */
const warnedWithheldCommentComposers = new Set<string>();

/** Test seam: forget which blocks have already been told. */
export function resetWithheldCommentComposerWarnings(): void {
  warnedWithheldCommentComposers.clear();
}

/**
 * The author-facing half of {@link feedTypesAdmitComments} (objectstack#34371):
 * once per block (`block` plus the node's `id`, when it has one) and authored
 * `types`, name the block, its `types` and both fixes. Called only where the
 * composer would otherwise have been offered (`showCommentInput` not `false`).
 */
export function warnWithheldCommentComposer(block: string, nodeId: string | undefined, types: unknown): void {
  const scope = nodeId ? `${block} "${nodeId}"` : block;
  const shown = JSON.stringify(types);
  warnOnce(warnedWithheldCommentComposers, scope, [shown], () =>
    `[${scope}] offers no comment composer and no Comments-only filter: its \`types\` (${shown}) `
      + 'leaves out "comment", so a comment posted here would be stored and never shown on this block. '
      + 'To take comments on this block, add "comment" to `types`; to keep it activity-only, '
      + 'set `showCommentInput: false`.');
}

/**
 * What the contract admits as this block's row cap: a positive integer NUMBER.
 *
 * `@objectstack/spec` declares the member `z.number().int().positive()`
 * (`RecordActivityProps.limit`, `.default(20)`, described there as "Number of
 * items to load per page"). `z.number()` refuses every non-number outright, so
 * a numeric STRING (`'5'`, `' 5 '`, `'0x10'`), a boolean and an array are values
 * the contract REFUSES, not spellings this renderer may read (objectui#10145,
 * ruled STOP). ⛔ No `Number(value)` in front of this check: that coercion
 * admitted `'5'` -> 5, `true` -> 1, `[7]` -> 7 and `'0x10'` -> 16, a second
 * accepted set wider than the declaration (AGENTS.md #0.1).
 *
 * The predicate lives ONCE, here; the resolver and the diagnostic both read it,
 * so a value refused by one cannot be admitted by the other.
 */
function isUsableActivityLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

/**
 * The ONE resolver for this block's row cap (objectui#10096, objectui#10145).
 *
 * A refused value is dropped for this block's own default.
 *
 * ⛔ Not `Math.floor`, which objectui#10096 replaced: flooring REPAIRED an
 * authored `2.5` into a two-row window and handed it back as a result, so the
 * author got a silently different number than the one they wrote. Refusing and
 * defaulting is the answer the sibling `record:history` gives through
 * `normalizeHistoryLimit`, and the answer objectui#9925 landed at three further
 * read points (all three test `typeof value === 'number'` first, as this does).
 *
 * `NaN` and both infinities are refused (not integers); `0` and negatives are
 * refused (not positive); `undefined` is the unauthored case and resolves to
 * the default without being a refusal.
 *
 * ⚠️ FAIL-SOFT on purpose: throwing would take out a record page over one
 * declaration. It is NOT silent — the renderers that call this state every
 * refusal through `describeRefusedFeedLimit` (objectui#10097 ruled "always
 * warn" for the family; objectui#10145 extends the refused set to non-numbers).
 * This function stays pure so it can run on every render.
 *
 * ⭐ Shared with `record:chatter` / `record:discussion`, which resolve
 * `feed.limit` through this same function — `RecordChatterProps.feed` is
 * `RecordActivityProps`, so it is the same declared member and the same
 * refusal.
 */
export function normalizeLimit(value: unknown): number {
  return isUsableActivityLimit(value) ? value : DEFAULT_ACTIVITY_LIMIT;
}

/**
 * Render an authored value so its TYPE survives into the message: `'5'` and
 * `5` must not print identically, since the difference is the whole refusal.
 */
function formatAuthoredLimit(value: unknown): string {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') return JSON.stringify(value);
  try {
    const json = JSON.stringify(value);
    if (json !== undefined) return json;
  } catch {
    // fall through to String()
  }
  return String(value);
}

/**
 * The diagnostic half of the row-cap refusal for the blocks that resolve
 * through `normalizeLimit` (`record:activity`, `record:chatter`,
 * `record:discussion`). `null` means "nothing to say": an absent `limit`
 * (`undefined` / `null`) is not a mistake, and a usable one is not either.
 *
 * Callers fire it from an effect keyed on the declaration — the channel
 * objectui#9925 uses at its three read points — never from render.
 */
export function describeRefusedFeedLimit(block: string, authored: unknown): string | null {
  if (authored === undefined || authored === null) return null;
  if (isUsableActivityLimit(authored)) return null;
  return (
    `[ObjectUI] ${block} row cap: declared limit: ${formatAuthoredLimit(authored)} `
    + `(${Array.isArray(authored) ? 'array' : typeof authored}), which is not a positive integer number. `
    + 'The spec declares `limit` as z.number().int().positive() and refuses strings, '
    + 'booleans, fractions, zero and negatives, so it was ignored and this block '
    + `fell back to its default row cap (${DEFAULT_ACTIVITY_LIMIT}).`
  );
}

/**
 * Timestamp of a `sys_activity` row.
 *
 * Prefers the explicit `timestamp` column but tolerates older rows where the
 * driver leaked the literal default `"NOW()"` — `created_at` is always a real
 * ISO date. Copied from `RecordDetailView`'s merge for the same reason the
 * type map is: same rows, same quirk.
 */
export function activityTimestamp(row: SysActivityRow): string {
  const when = row.timestamp;
  if (!when || when === 'NOW()' || Number.isNaN(Date.parse(String(when)))) {
    return String(row.created_at ?? '');
  }
  return String(when);
}

/**
 * `sys_activity.type` values this map has never heard of, already warned about.
 *
 * Module scope so one unknown type warns ONCE rather than once per row: a
 * 200-row page of the same unknown type is one authoring mistake, not two
 * hundred. Same shape as the evaluator's fail-open warning
 * (`core/src/evaluator/fieldRules.ts`, objectstack#5149) — skipping something
 * an author declared is loud, not silent.
 */
const warnedUnknownActivityTypes = new Set<string>();

/**
 * Say out loud that a row reached the timeline through the generic fallback.
 *
 * Deliberately NOT fired for a type this map knows and deliberately drops
 * (`commented` / `mentioned` / `login` / `logout` → `undefined`): those are
 * decisions, and a warning about a decision is noise that teaches authors to
 * ignore the channel. It fires only for a value outside the table entirely.
 *
 * Since objectui#5969 that value is RENDERED rather than dropped
 * ({@link UNMAPPED_ACTIVITY_FEED_TYPE}), so the diagnostic no longer reports
 * lost data — it reports a MISSING DECISION, which is the thing that is still
 * wrong. The row is visible; what it is missing is the specific icon and colour
 * a mapped type gets. That is the channel by which an author-extended value
 * becomes a mapping somebody made on purpose.
 */
function warnUnknownActivityType(type: string): void {
  // Unscoped: `sys_activity.type` is a value in the DATA, not a member any
  // block's author wrote, so one unknown type is one missing mapping wherever
  // it renders.
  warnOnce(warnedUnknownActivityTypes, '', [type], () =>
    `[record:activity] rendered a sys_activity row with type "${type}" through the `
      + `generic "${UNMAPPED_ACTIVITY_FEED_TYPE}" presentation: no feed item type is `
      + 'mapped for it. `sys_activity.type` is author-extensible ('
      + 'ruled 2026-08-24) and is not validated on write, so a producer can store a '
      + 'value the platform never declared — the row is shown rather than dropped. '
      + 'Map it in ACTIVITY_TYPE_TO_FEED_TYPE (@object-ui/plugin-detail) to give it '
      + 'its own presentation.');
}

/** Test seam: forget which unknown types have already been warned about. */
export function resetUnknownActivityTypeWarnings(): void {
  warnedUnknownActivityTypes.clear();
}

/**
 * The name of whoever acted on a `sys_activity` row, or `null` when the row
 * names nobody this viewer can name (objectui#12067). One reading for every
 * surface that shows these rows: `record:history`, and through
 * {@link activityRowToFeedItem} the `record:activity` block and the console
 * record page's merged feed.
 *
 *  1. `actor_name`, when it is non-blank. It is the snapshot the writer took at
 *     the time of the action, so it wins even over the user's current name.
 *  2. `actor_id`, a lookup to `sys_user`. A read that passes
 *     `$expand: ['actor_id']` gets the user's record in place of the id, and
 *     that record's `name` (`sys_user`'s declared name field) names the actor.
 *     The engine expands every row of a page in one batched read. This is the
 *     row the `@objectstack/*` 17.7.0 writer leaves: `actor_id` set and no
 *     `actor_name` (objectstack#22510 fills `actor_name` from then on).
 *  3. `null`, so the caller shows its existing fallback. That covers a row
 *     with neither, and an `actor_id` the engine kept as the bare id because
 *     this viewer may not read that user or the user is gone. A raw id is
 *     never shown as a name.
 */
export function activityActorName(row: SysActivityRow): string | null {
  const snapshot = row?.actor_name;
  if (typeof snapshot === 'string' && snapshot.trim()) return snapshot.trim();
  const actor = row?.actor_id;
  if (actor && typeof actor === 'object') {
    const name = (actor as { name?: unknown }).name;
    if (typeof name === 'string' && name.trim()) return name.trim();
  }
  return null;
}

/**
 * Who a `sys_activity` row says acted, as one line: {@link activityActorName}
 * (else `systemActorLabel`), and, when an administrator made the write from an
 * impersonation session, that administrator beside them.
 */
export function activityActorLine(
  row: SysActivityRow,
  systemActorLabel: string,
  impersonatedActorTemplate?: string,
  unknownUserLabel = 'Unknown',
  agentActorTemplates?: AgentActorTemplates,
): string {
  const actor = activityActorName(row) ?? systemActorLabel;
  // An administrator the writer could not name is still an administrator: the
  // unknown-user text, never "System" and never the raw id.
  const admin = activityImpersonatorName(row, unknownUserLabel);
  const recordedAs = admin ? composeImpersonatedActor(impersonatedActorTemplate, admin, actor) : actor;
  // An AI employee's write is credited to the agent, as the subject it ran as
  // (objectstack#41776): "AI employee Ticket summarizer (as Dev Admin) · run RUN".
  const agent = activityAgentPerformer(row);
  if (agent) return composeAgentActor(agentActorTemplates, agent, recordedAs);
  // A connected application's write names the application beside the person
  // (objectstack#42850): "Claude (as Priya Shah)". From an impersonation
  // session `recordedAs` already names the administrator, who stays on the line.
  const app = activityConnectedApp(row);
  return app ? composeConnectedAppActor(agentActorTemplates, app, recordedAs) : recordedAs;
}

/**
 * The run part of an AI employee's actor line, as its own facts
 * (objectstack#41776): the agent's machine name and the run id the row names,
 * the actor line without the run, and the run part alone. `null` when no
 * agent run made the write. The two texts are the halves
 * {@link activityActorLine} joins, by the same templates.
 */
export function activityAgentRun(
  row: SysActivityRow,
  systemActorLabel: string,
  impersonatedActorTemplate?: string,
  unknownUserLabel = 'Unknown',
  agentActorTemplates?: AgentActorTemplates,
): NonNullable<FeedItem['agentRun']> | null {
  const agent = activityAgentPerformer(row);
  if (!agent?.runId) return null;
  const actor = activityActorName(row) ?? systemActorLabel;
  const admin = activityImpersonatorName(row, unknownUserLabel);
  const recordedAs = admin ? composeImpersonatedActor(impersonatedActorTemplate, admin, actor) : actor;
  return {
    agentName: agent.name,
    runId: agent.runId,
    actorLead: composeAgentActor(agentActorTemplates, { label: agent.label }, recordedAs),
    runText: composeAgentRun(agentActorTemplates, agent.runId),
  };
}


/**
 * The translated templates of an AI employee's actor line (objectstack#41776):
 * `actor` with `{{agent}}` and `{{user}}`, the translated
 * `detail.agentActor`; `run` with `{{run}}`, the translated
 * `detail.agentRun`, appended when the row names the run. The texts of a
 * connected application's line ride with them (`./connectedAppActor`), so a
 * caller hands one bag for every performer that is not the person.
 */
export interface AgentActorTemplates extends ConnectedAppActorTemplates {
  actor?: string;
  run?: string;
}

/** English templates of {@link AgentActorTemplates}. */
export const AGENT_ACTOR_FALLBACK = 'AI employee {{agent}} (as {{user}})';
export const AGENT_RUN_FALLBACK = 'run {{run}}';

/**
 * The in-product agent that performed this row's write, and the agent run it
 * wrote in, or `null` when no agent did (objectstack#41776).
 *
 * plugin-audit copies the ledger's performer keys onto the row's `metadata`
 * JSON: `performed_by` (the agent's name), `agent_run_id`, and in a chat
 * `conversation_id` / `confirmation_id`, plus `performed_by_name`, the
 * agent's label as the writer read it (ruling Q1 A, like
 * `impersonated_by_name`). `performed_by` also holds an MCP OAuth client id,
 * which carries none of the three marks; the spec says a mark is what names
 * an in-product agent, so a row without one is not read as an agent's. A
 * connected application's row is `activityConnectedApp`'s to read
 * (`./connectedAppActor`).
 *
 * The label is the agent's name on a row written before the label was
 * snapshotted: the name is the fact the row holds, and it is what the Runs
 * tab lists the agent under.
 *
 * Only a row the platform wrote is read this way. App code adds entries
 * through `ctx.activity.append`, which takes any `metadata` key the
 * platform's own entries do not reserve — the performer keys included — and
 * stamps the row's `origin` with the body that wrote it; plugin-audit's
 * record-write mirror leaves `origin` empty. So a row whose `origin` names a
 * body is an app's entry, and it keeps its plain actor line: an app cannot
 * have the feed credit its entry to an AI employee.
 */
export function activityAgentPerformer(row: SysActivityRow): { name: string; label: string; runId?: string } | null {
  if (typeof row?.origin === 'string' && row.origin.trim()) return null;
  const raw = row?.metadata;
  if (typeof raw !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const meta = parsed as Record<string, unknown>;
  const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  const agent = text(meta.performed_by);
  if (!agent) return null;
  const runId = text(meta.agent_run_id);
  if (!runId && !text(meta.conversation_id) && !text(meta.confirmation_id)) return null;
  return { name: agent, label: text(meta.performed_by_name) ?? agent, ...(runId ? { runId } : {}) };
}

/**
 * The actor line of an AI employee's write: `templates.actor` (else
 * {@link AGENT_ACTOR_FALLBACK}) with `{{agent}}` and `{{user}}` filled in,
 * then `templates.run` (else {@link AGENT_RUN_FALLBACK}) when the run is named.
 */
export function composeAgentActor(
  templates: AgentActorTemplates | undefined,
  agent: { label: string; runId?: string },
  user: string,
): string {
  const actor = templates?.actor && templates.actor.includes('{{agent}}') ? templates.actor : AGENT_ACTOR_FALLBACK;
  const line = interpolateNames(actor, { agent: agent.label, user });
  if (!agent.runId) return line;
  return `${line} · ${composeAgentRun(templates, agent.runId)}`;
}

/** The run part of the line: `templates.run` (else {@link AGENT_RUN_FALLBACK}) with `{{run}}` filled in. */
export function composeAgentRun(templates: AgentActorTemplates | undefined, runId: string): string {
  const run = templates?.run && templates.run.includes('{{run}}') ? templates.run : AGENT_RUN_FALLBACK;
  return run.split('{{run}}').join(runId);
}

/**
 * The English template of the actor line a write made from an impersonation
 * session reads as. `{{admin}}` is the administrator at the keyboard and
 * `{{user}}` the impersonated user the write is recorded as; a caller passes
 * the translated `detail.impersonatedActor` in its place.
 */
export const IMPERSONATED_ACTOR_FALLBACK = '{{admin}} on behalf of {{user}}';

/**
 * The administrator who made this row's write from an impersonation session,
 * or `null` for every write the user made themselves. The writer
 * (`@objectstack/plugin-audit`) stamps `metadata.impersonated_by` with the
 * administrator's id and `metadata.impersonated_by_name` with their name as it
 * read it; the name is what can be shown, so a row that carries only the id
 * still names an administrator, by the localized unknown-user text the caller
 * passes as `unknownLabel`.
 */
export function activityImpersonatorName(row: SysActivityRow, unknownLabel?: string): string | null {
  const raw = row?.metadata;
  if (typeof raw !== 'string') return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const meta = parsed as { impersonated_by?: unknown; impersonated_by_name?: unknown };
  if (typeof meta.impersonated_by !== 'string' || !meta.impersonated_by.trim()) return null;
  const name = meta.impersonated_by_name;
  if (typeof name === 'string' && name.trim()) return name.trim();
  return unknownLabel ?? null;
}

/**
 * The actor line 「Dev Admin 代王工操作」: `template` (the translated
 * `detail.impersonatedActor`, or {@link IMPERSONATED_ACTOR_FALLBACK}) with
 * `{{admin}}` and `{{user}}` filled in.
 */
export function composeImpersonatedActor(template: string | undefined, admin: string, user: string): string {
  const pattern = template && template.includes('{{admin}}') ? template : IMPERSONATED_ACTOR_FALLBACK;
  return interpolateNames(pattern, { admin, user });
}

/** Whether a `sys_activity` row is an approval step (objectstack#35723). See {@link APPROVAL_ACTIVITY_FEED_TYPE}. */
function isApprovalStepRow(row: SysActivityRow, rawType: string, activityKind: string | undefined): boolean {
  return rawType === APPROVAL_ACTIVITY_TYPE
    && activityKind === APPROVAL_ACTIVITY_KIND
    && row?.source_object === APPROVAL_ACTIVITY_SOURCE_OBJECT;
}

/**
 * One `sys_activity` row → one {@link FeedItem}, or `null` when the row is not
 * record activity (see {@link ACTIVITY_TYPE_TO_FEED_TYPE}).
 *
 * Three outcomes, and the difference between the last two is the whole of the
 * direction-4 ruling (2026-08-24, objectstack `88b9d749a`):
 *
 *  - a type mapped to a feed type renders with THAT presentation;
 *  - a type the table maps to `undefined` is a DELIBERATE exclusion — `null`,
 *    quietly, because a warning about a decision teaches authors to ignore the
 *    channel;
 *  - a type the table does not contain at all is an AUTHOR-EXTENDED value under
 *    the ruled open vocabulary. It renders through
 *    {@link UNMAPPED_ACTIVITY_FEED_TYPE} and says so once. It used to return
 *    `null` here, which made every extended value invisible — the same outcome
 *    objectui#5840 was filed for, reached by a different route.
 *
 * One override sits on top of the first outcome (objectui#12106): a row whose
 * type maps to a feed type `showCompleted` hides, but which carries the
 * milestone marker, renders as {@link MILESTONE_ACTIVITY_FEED_TYPE}. A
 * milestone is not a completed activity. A row without the marker is mapped
 * exactly as before.
 */
export function activityRowToFeedItem(
  row: SysActivityRow,
  systemActorLabel: string,
  impersonatedActorTemplate?: string,
  unknownUserLabel?: string,
  agentActorTemplates?: AgentActorTemplates,
): FeedItem | null {
  const rawType = String(row?.type);
  const known = Object.prototype.hasOwnProperty.call(ACTIVITY_TYPE_TO_FEED_TYPE, rawType);
  if (!known) warnUnknownActivityType(rawType);
  const mapped = known ? ACTIVITY_TYPE_TO_FEED_TYPE[rawType] : UNMAPPED_ACTIVITY_FEED_TYPE;
  if (!mapped) return null;
  // The kind is read for every row since objectstack#25959: the timeline's
  // fold needs it to keep a milestone fired as an `updated` row out of a run
  // of plain updates. The milestone override still applies only to a row that
  // would otherwise be hidden as completed.
  const activityKind = activityKindOf(row);
  const feedType = COMPLETED_FEED_TYPES.has(mapped) && activityKind === ACTIVITY_MILESTONE_KIND
    ? MILESTONE_ACTIVITY_FEED_TYPE
    : isApprovalStepRow(row, rawType, activityKind)
      ? APPROVAL_ACTIVITY_FEED_TYPE
      : mapped;
  const changedFields = activityChangedFields(row);
  const fieldChanges = activityFieldChangesOf(row);
  const companyChange = companyChangeOf(row.metadata);
  const recordFacts = activityRecordFacts(row);
  const agentRun = activityAgentRun(row, systemActorLabel, impersonatedActorTemplate, unknownUserLabel, agentActorTemplates);
  const item: FeedItem & ActivityRecordFacts & PerformerActorFacts & CompanyChangeFact = {
    id: row.id as string | number,
    type: feedType,
    // `systemActorLabel` only when no person can be named (objectui#12067):
    // a row a user made used to read "System" whenever `actor_name` was empty.
    // A write made from an impersonation session names the administrator
    // beside the user it is recorded as: 「Dev Admin 代王工操作」.
    // An AI employee's write names the agent and the run (objectstack#41776).
    actor: activityActorLine(row, systemActorLabel, impersonatedActorTemplate, unknownUserLabel, agentActorTemplates),
    // The run as its own facts, so the timeline can draw it apart from the
    // actor and link it where the reader may open the run.
    ...(agentRun ? { agentRun } : {}),
    ...(activityAgentPerformer(row) || activityConnectedApp(row) ? { actorNamesPerformer: true as const } : {}),
    actorAvatarUrl: row.actor_avatar_url ?? undefined,
    body: row.summary ?? '',
    createdAt: activityTimestamp(row),
    // ADR-0052 ActivityPointer: drill from the one-line summary to the rich
    // source record (a `sys_email` row, a call/meeting task, …).
    sourceObject: row.source_object ?? undefined,
    sourceId: (row.source_id ?? undefined) as string | number | undefined,
    // What the timeline's fold keys on (objectstack#25959). `type` above is
    // the presentation, shared by five activity types; these say which row
    // this is and who wrote it.
    activityType: rawType,
    ...(activityKind ? { activityKind } : {}),
    actorId: activityActorId(row),
    ...(changedFields ? { changedFields } : {}),
    // Each changed field with its before and after values, as served to this
    // reader (objectstack#36290). See `activityFieldChangesOf`.
    ...(fieldChanges ? { fieldChanges } : {}),
    // A move to another company, by id: the timeline reads the names (objectstack#44086).
    ...(companyChange ? { companyChange } : {}),
    // Which record the summary names, and by what name, as stored
    // (objectstack#29962). See `withReaderRecordName`.
    ...recordFacts,
    // A record write's row served without its recorded details: the timeline
    // says "Details not shown for now" (`activityRowDetailsWithheld`).
    ...(activityRowDetailsWithheld(row) ? { detailsWithheld: true } : {}),
  };
  return item;
}

/**
 * The record a `sys_activity` row is about, as the row stores it
 * (objectstack#29962): `record_id`, and `record_label`, the record's name as
 * the WRITER read it. plugin-audit stores that name when the write happens and
 * interpolates the same text, quoted, into `summary`; the server composes the
 * rest of the summary in the reader's language on read, but not the name.
 *
 * What an activity item carries beyond {@link FeedItem} for
 * {@link withReaderRecordName}. Package-local hand-off: written by
 * {@link activityRowToFeedItem}, read by {@link withReaderRecordName}, never
 * authored.
 */
interface ActivityRecordFacts {
  activityRecordId?: string;
  activityRecordLabel?: string;
}

/** The row's {@link ActivityRecordFacts}, or none when it does not carry both columns. */
function activityRecordFacts(row: SysActivityRow): ActivityRecordFacts {
  const id = row?.record_id;
  const label = row?.record_label;
  if (typeof id !== 'string' && typeof id !== 'number') return {};
  if (typeof label !== 'string' || label.trim() === '') return {};
  return { activityRecordId: String(id), activityRecordLabel: label };
}

/** The page record's name, as the reader reads it. */
export interface ReaderRecordName {
  /** The record's id, as `sys_activity.record_id` names it. */
  recordId: string;
  /** The value of the object's name field on the reader's copy of the record. */
  name: string;
}

/**
 * The page record's name for THIS reader, or `null` when the activity feed
 * should keep the stored name (objectstack#29962).
 *
 * The name is the value of the object's name field ({@link resolveNameField},
 * the ADR-0079 ladder plugin-audit titles the row by) on the record the page
 * read, so it is the text the record's H1 shows. Only an object whose name
 * field is a FORMULA is answered: such a name can be composed in the reader's
 * language (`label(record.FIELD)`), so the writer's copy is the wrong one for
 * this reader. A stored name field is the record's own datum, the same in
 * every language, and the name a row stored then is the name it had then: a
 * rename does not rewrite the older rows.
 */
export function readerRecordNameOf(
  objectSchema: unknown,
  record: unknown,
  recordId: unknown,
): ReaderRecordName | null {
  if ((typeof recordId !== 'string' && typeof recordId !== 'number') || recordId === '') return null;
  const field = resolveNameField(objectSchema);
  if (!field) return null;
  const fields = (objectSchema as { fields?: Record<string, { type?: unknown } | undefined> } | null | undefined)
    ?.fields;
  if (fields?.[field]?.type !== 'formula') return null;
  const name = recordDisplayValueAt(record, field);
  return name ? { recordId: String(recordId), name } : null;
}

/**
 * The quotes plugin-audit's summary templates put around the record's name:
 * `"…"` (en, zh-CN, es-ES) and `「…」` (ja-JP).
 */
const RECORD_NAME_QUOTES: ReadonlyArray<readonly [string, string]> = [
  ['"', '"'],
  ['「', '」'],
];

/**
 * `summary` with the record's stored name replaced by `name`, where the
 * summary quotes it; `summary` itself when it does not. Only the first quoted
 * occurrence is the name: every template that names the record names it once,
 * before anything else it quotes.
 */
export function readerRecordSummary(summary: string, stored: string, name: string): string {
  if (stored === name) return summary;
  for (const [open, close] of RECORD_NAME_QUOTES) {
    const quoted = `${open}${stored}${close}`;
    const at = summary.indexOf(quoted);
    if (at >= 0) return `${summary.slice(0, at)}${open}${name}${close}${summary.slice(at + quoted.length)}`;
  }
  return summary;
}

/**
 * The feed with every activity row of the page record naming the record as
 * the reader reads it (objectstack#29962). A row of another record, a row with
 * no stored name, and a summary that does not quote the stored name are kept
 * as they are. Answers `items` itself when no row changes, so a reader in the
 * writer's language gets the feed it was handed.
 */
export function withReaderRecordName<T extends FeedItem>(items: T[], reader: ReaderRecordName | null): T[] {
  if (!reader) return items;
  let changed = false;
  const out = items.map((item) => {
    const facts = item as T & ActivityRecordFacts;
    if (facts.activityRecordId !== reader.recordId || !facts.activityRecordLabel || !item.body) return item;
    const body = readerRecordSummary(item.body, facts.activityRecordLabel, reader.name);
    if (body === item.body) return item;
    changed = true;
    return { ...item, body };
  });
  return changed ? out : items;
}

/** The subset of `RecordActivityProps` that decides which items survive. */
export interface FeedConfigFilters {
  types?: unknown;
  showCompleted?: unknown;
  unifiedTimeline?: unknown;
  limit?: unknown;
}

export interface AppliedFeed {
  /** Items to render, newest last (chronological, as the timeline reads). */
  items: FeedItem[];
  /** How many items the filters kept before `limit` trimmed the page. */
  total: number;
  /** True when `total` exceeds the current page — drives "Load more". */
  hasMore: boolean;
}

/**
 * Apply the block's declared filters to a feed, whatever its source.
 *
 * Order matters and is asserted: structural exclusions first
 * (`unifiedTimeline`, `showCompleted`), then the explicit `types` allow-list,
 * then pagination — so `limit` counts items the author can actually see.
 *
 * `pageSize` is the effective window (`limit` on first render, grown by
 * "Load more"); it is separate from `config.limit` so paging does not have to
 * rewrite the authored config.
 *
 * `block` is the registered name of the block whose config this is; the
 * `types` diagnostics are addressed to it (objectui#9557, see
 * {@link normalizeFilterMode}).
 */
export function applyFeedConfig(
  items: readonly FeedItem[],
  config: FeedConfigFilters,
  pageSize: number,
  block: string,
): AppliedFeed {
  let kept = items.slice();

  // `unifiedTimeline: false` — do not mix field changes into the comment
  // stream. The spec's own wording for the default is "Mix field changes and
  // comments in one timeline (Airtable style)", so switching it off is
  // precisely the un-mixing: the panel becomes a discussion stream and the
  // record's field history stays in `record:history`, where it has its own
  // block.
  if (config.unifiedTimeline === false) {
    kept = kept.filter((i) => i.type !== 'field_change');
  }

  // `showCompleted` — spec default false, i.e. completed activities are hidden
  // unless asked for. See COMPLETED_FEED_TYPES for why this reads as a feed
  // type here. A logged interaction is not a finished task and is kept
  // (objectui#12228): it stays a `task` item, so `types` below still selects
  // it as one.
  if (config.showCompleted !== true) {
    kept = kept.filter((i) => !COMPLETED_FEED_TYPES.has(i.type) || isLoggedInteraction(i));
  }

  // `types` — an explicit allow-list of feed item types.
  //
  // The test is `!== undefined`, not truthiness, and the difference is the whole
  // of objectui#5841: an EMPTY allow-list is a filter that keeps nothing, not an
  // absent filter. `normalizeFeedTypes` returns `undefined` only when no `types`
  // key was authored; `[]` means the author wrote one and nothing in it survived
  // — `types: []`, or a list whose every member is unrecognised. Both filter to
  // nothing, which is the NARROW answer. Reading either as "no filter" was the
  // defect: it widened a typo into "show the user every activity on the record".
  const types = normalizeFeedTypes(config.types, block);
  if (types !== undefined) {
    const allowed = new Set<string>(types);
    kept = kept.filter((i) => allowed.has(i.type));
  }

  const total = kept.length;
  // An INTERNAL clamp, settled as one rather than removed (objectui#10096).
  //
  // The expression is the `Math.max(1, …)` objectui#10093 took off
  // `record:history`, but it is not the same defect there and here. There it
  // sat between an UNNORMALIZED authored member and the wire, so it REPAIRED a
  // cap the contract refuses into a one-row window. Here `pageSize` is not an
  // authored member at all: it is the paging WINDOW, and both call sites
  // compute it identically as `limit * (extraPages + 1)` — `limit` already
  // {@link normalizeLimit}'s answer, `extraPages` a `React.useState(0)` whose
  // only writer is `setExtraPages((n) => n + 1)`. This function is exported
  // from this module but not from the package barrel, so those two renderers
  // are the whole production population.
  //
  // ⇒ a positive integer times a positive integer. `Math.floor` is the
  // identity on it, the `||` arm never fires and `Math.max(1, …)` never lifts:
  // there is no refused authored value here for the clamp to repair. That
  // reading rests on {@link normalizeLimit} returning an INTEGER, and the pin
  // named "a refused cap widens the window to the default rather than
  // narrowing it" is what ties the two sites together — it goes red if a
  // fraction ever reaches this line again, because then this floor, not the
  // resolver, would be deciding the window.
  const size = Math.max(1, Math.floor(pageSize) || DEFAULT_ACTIVITY_LIMIT);
  // Newest first when trimming a page, chronological when rendering: the feed
  // reads oldest→newest, so a page of `size` is the LAST `size` items.
  const page = total > size ? kept.slice(total - size) : kept;
  return { items: page, total, hasMore: total > size };
}

/**
 * The longest gap between two adjacent updates that still folds them into one
 * row (objectstack#25959). Measured between NEIGHBOURS, not from the first
 * entry, so a flow that writes the record every few minutes for an hour is one
 * run, and a gap longer than this starts a new one.
 */
export const FOLD_WINDOW_MS = 10 * 60 * 1000;

/** One row of the rendered timeline: a feed item, or a run of folded updates. */
export type ActivityTimelineEntry =
  | { kind: 'item'; item: FeedItem }
  | { kind: 'fold'; id: string; items: FeedItem[] };

/**
 * Whether a feed item is a plain update that may fold (objectstack#25959).
 *
 * Only an `updated` row read from `sys_activity`: `activityType` is set by
 * `activityRowToFeedItem`, so a host item without it never folds. A row with a
 * domain kind (`activityKind`, a fired milestone) is an event in its own
 * right and never folds, and neither does a create, a delete, a comment or a
 * completed task, whose `activityType` is not `updated`. A row whose summary
 * is empty still folds and still counts.
 */
function isFoldableUpdate(item: FeedItem): boolean {
  return (
    item.activityType === 'updated'
    && item.type === 'field_change'
    && item.activityKind === undefined
    && !item.parentId
  );
}

function foldTime(item: FeedItem): number {
  return item.createdAt ? Date.parse(item.createdAt) : Number.NaN;
}

/**
 * Whether `next` continues the run `prev` ends: the same actor (`actorId`,
 * `null` for the system, and the same display name, so two unnamed writers are
 * never merged into one), and no more than {@link FOLD_WINDOW_MS} apart.
 */
function continuesRun(prev: FeedItem, next: FeedItem): boolean {
  if ((prev.actorId ?? null) !== (next.actorId ?? null)) return false;
  if (prev.actor !== next.actor) return false;
  const a = foldTime(prev);
  const b = foldTime(next);
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  return Math.abs(b - a) <= FOLD_WINDOW_MS;
}

/**
 * Fold runs of consecutive updates by one actor into single timeline rows
 * (objectstack#25959).
 *
 * Rendering only. Every item stays in the feed and in its run, in order, so
 * expanding a fold shows each entry as it was written; nothing is dropped or
 * merged in the data. A run is adjacent items of the list as the reader sees
 * it (after the filter), each a foldable update ({@link isFoldableUpdate}) that
 * continues the one before it ({@link continuesRun}). Any other row between two
 * updates ends the run. A run of one is an ordinary row.
 */
export function foldFeedItems(items: readonly FeedItem[]): ActivityTimelineEntry[] {
  const entries: ActivityTimelineEntry[] = [];
  let run: FeedItem[] = [];
  const flush = () => {
    if (run.length > 1) {
      entries.push({ kind: 'fold', id: `fold:${String(run[0].id)}`, items: run });
    } else if (run.length === 1) {
      entries.push({ kind: 'item', item: run[0] });
    }
    run = [];
  };
  for (const item of items) {
    if (!isFoldableUpdate(item)) {
      flush();
      entries.push({ kind: 'item', item });
      continue;
    }
    if (run.length > 0 && !continuesRun(run[run.length - 1], item)) flush();
    run.push(item);
  }
  flush();
  return entries;
}

/** Sort a feed chronologically and de-duplicate by id (feeds are append-only). */
export function mergeFeedItems(...groups: readonly FeedItem[][]): FeedItem[] {
  const byId = new Map<string, FeedItem>();
  for (const group of groups) {
    for (const item of group) byId.set(String(item.id), item);
  }
  return Array.from(byId.values()).sort((a, b) => {
    const ta = a.createdAt ? Date.parse(a.createdAt) : 0;
    const tb = b.createdAt ? Date.parse(b.createdAt) : 0;
    return (Number.isNaN(ta) ? 0 : ta) - (Number.isNaN(tb) ? 0 : tb);
  });
}

/**
 * Whether a rejected feed read — `sys_activity` or `sys_comment` — was REFUSED
 * (objectui#11195): the server answered, and the answer was "not for you".
 *
 * A refused read and an empty read are different answers about the record, and
 * the panel used to give both the same one. Every failure on the feed landed on
 * `No activity recorded` / `No comments yet`, so a member the server refused
 * read a permission wall as a record where nothing had happened. The panel now
 * shows a no-permission state for a refused read instead, and keeps the empty
 * state for a read that answered with zero rows.
 *
 * The verdict is `classifyLoadError`'s (`@object-ui/react`), the read
 * classifier `ListView`'s error panel and `RecordAttachmentsPanel` already
 * share. Nothing here reads a status or a code of its own. Refused means the
 * two kinds that are about the caller:
 *
 *   - `forbidden`: 403, or a `PERMISSION_DENIED` / `FORBIDDEN` envelope;
 *   - `unauthorized`: 401, or `UNAUTHORIZED` / `UNAUTHENTICATED`.
 *
 * ⚠️ The 401 half is a deliberate difference from `RecordAttachmentsPanel`,
 * whose `denied` state does not claim a 401. The triage on objectui#11195 ruled
 * it for this panel: any refused read (401 / 403, or a permission envelope)
 * shows the no-permission state.
 *
 * NOT refused, so these keep today's empty state:
 *
 *   - `api-disabled` (`OBJECT_API_DISABLED` 404 / `OBJECT_API_METHOD_NOT_ALLOWED`
 *     405): a property of the object's metadata, not of the caller, and no
 *     permission grant changes it;
 *   - a bare 404 (`sys_activity` on a deployment without the audit plugin).
 *     The ObjectStack adapter already answers that as zero rows; another
 *     adapter's rejection classifies as `network` and lands here;
 *   - `rejected` (400) and `network` (a 5xx, an unreachable server). Those are
 *     failures, not refusals. The panel has no error state of its own, so they
 *     still render the empty state.
 *
 * ⛔ A refusal is not retried. A refused read is the same answer on every
 * retry, so the callers write it into state and do not re-issue the read.
 */
export function isRefusedFeedRead(err: unknown): boolean {
  const kind = classifyLoadError(err);
  return kind === 'forbidden' || kind === 'unauthorized';
}
