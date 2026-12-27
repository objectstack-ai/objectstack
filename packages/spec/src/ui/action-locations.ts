// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The action location vocabulary as plain arrays: every location an action can
 * declare, and the subset an action written on a page component can carry.
 *
 * Moved out of `./action.zod.ts` (#40029, the enum twins) so a browser consumer
 * can read the locations without linking zod: `./action.zod.ts` builds
 * `ActionLocationSchema` and `PageComponentActionLocationSchema` from these
 * arrays (`z.enum(ACTION_LOCATIONS, { error })`, one declaration of the values,
 * the retired-word error maps unchanged) and re-exports both, so
 * `@objectstack/spec/ui` serves the SAME arrays `@objectstack/spec/browser-safe`
 * does. This module is in the `./browser-safe` graph, which
 * `check:browser-reachable-entries` holds zod-free across every chunk it
 * reaches — ⛔ no `zod` import here, direct or through a relative hop.
 */

/**
 * Action Location — what an action acts on, and so where it can surface.
 *
 * Canonical list (single source of truth for the whole platform). Renderers,
 * the ActionEngine, the Studio designer dropdowns, and `objectui` consumers
 * MUST import from this constant rather than re-declaring their own enum —
 * adding a new location should require touching this one file only.
 *
 * Semantics (protocol 19, objectstack#36495; maintainer rulings 7213534162
 * and 7213827153):
 * - `list`            — acts on no record: drawn on the object's list page
 *                       toolbar ("New", import, export, an object-level run).
 * - `record`          — acts on one record: drawn on the record page (its
 *                       header, the side preview, a phone's bottom bar) AND
 *                       on each list row (the row's ⋮ menu). The word an
 *                       action that acts on a record writes by default.
 * - `record_page`     — acts on one record, on the record page only (not on
 *                       list rows).
 * - `record_row`      — acts on one record, on each list row only (every row
 *                       wherever the object is listed; not on the record page).
 * - `record_related`  — per-row action on each row of a related list shown inside
 *                       a parent record, in that parent's context only. Unlike
 *                       `record_row` (every row wherever the object is listed), it
 *                       never surfaces on the object's own list views.
 * - `record_section`  — actions surfaced inside a body section/tab of a record
 *                       (e.g. a Security tab grouping change-password, 2FA, etc.).
 *                       Drawn only by an authored record page block that renders
 *                       it; the standard record page (a phone, the side preview,
 *                       and an object with no authored page) does not draw it, so
 *                       an action that must reach every surface adds `record_page`
 *                       (with `component: 'action:menu'` to sit in the ⋯ menu).
 * - `selection`       — acts on many records: drawn on the selection bar a grid
 *                       shows once two or more of its rows are selected, on every
 *                       grid view of the object, and run once per selected record
 *                       (objectstack#36496). Until protocol 19 a view's
 *                       `bulkActions` list named these actions; the object's
 *                       `actionLayout.selection` orders the bar.
 *
 * Which of an object's record-page actions are buttons and which sit in the
 * page's ⋯ menu, and in what order, is the object's `actionLayout`; without
 * it, an action with `component: 'action:menu'` is drawn in the ⋯ menu only.
 *
 * Until protocol 19 the words named page parts: `list_toolbar` (now `list`),
 * `list_item` (now `record_row`), `record_header` and `record_more` (now
 * `record_page`, the `record_more`-only fold kept by `component:
 * 'action:menu'`), and an action on both a row and the record page now writes
 * `record`. The conversion `action-locations-acted-on` rewrites stored and
 * source metadata losslessly; the enum's error map tells an author who writes
 * an old word which word replaced it.
 *
 * `global_nav` was REMOVED in 17 (#6888, maintainer ruling 2026-08-09). It had
 * been declared here since the vocabulary was written and no product surface
 * ever served it: the console's ⌘K palette composes its groups from nav items,
 * objects, dashboards, pages, reports, recent items and record search, and
 * references no action metadata. Retired rather than implemented. This is an
 * enum VALUE, not a key, so there is no `retiredKey()` tombstone — the
 * prescription lives on the enum's own error map (`ActionLocationSchema` in
 * `./action.zod.ts`), keyed on
 * `issue.input` so that only the spelling which used to be legal is told it
 * "was removed". An object-less action's honest declaration is
 * `locations: []` (headless), not a location nothing renders.
 */
export const ACTION_LOCATIONS = [
  'list',
  'record',
  'record_page',
  'record_row',
  'record_related',
  'record_section',
  'selection',
] as const;

/**
 * The locations an action WRITTEN ON A PAGE COMPONENT can carry, and the
 * filter an `action:group` applies to its members: every
 * {@link ACTION_LOCATIONS} word except `selection`, in that order. The values
 * of `PageComponentActionLocationSchema` (`./action.zod.ts`, where the reason
 * `selection` is left out is documented).
 *
 * Filtered from {@link ACTION_LOCATIONS}, never a copy: a location the
 * vocabulary adds reaches these rows too.
 */
export const PAGE_COMPONENT_ACTION_LOCATIONS: readonly Exclude<(typeof ACTION_LOCATIONS)[number], 'selection'>[] =
  Object.freeze(
    ACTION_LOCATIONS.filter(
      (location): location is Exclude<(typeof ACTION_LOCATIONS)[number], 'selection'> => location !== 'selection',
    ),
  );

/**
 * The single places a `record:quick_actions` bar can draw actions for: every
 * {@link ACTION_LOCATIONS} word except `record` and `selection`, in that order.
 * What `RecordQuickActionsLocationSchema.options` answers (`./action.zod.ts`,
 * where the reasons the two are left out are documented);
 * `browser-safe-entry.test.ts` pins the two equal.
 *
 * Filtered from {@link ACTION_LOCATIONS}, never a copy: a location the
 * vocabulary adds reaches the bar too.
 */
export const RECORD_QUICK_ACTIONS_LOCATIONS: readonly Exclude<(typeof ACTION_LOCATIONS)[number], 'record' | 'selection'>[] =
  Object.freeze(
    ACTION_LOCATIONS.filter(
      (location): location is Exclude<(typeof ACTION_LOCATIONS)[number], 'record' | 'selection'> =>
        location !== 'record' && location !== 'selection',
    ),
  );
