// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Where each metadata type sits in Studio's left menu: its order and its tier
 * (objectstack ADR-0084; epic #36890, ruling on #37192; amended 2026-11-26,
 * "Placements, and what moves to Setup", objectstack#37564, #37920, #37087).
 *
 * One ordered list of `{ type, tier }`. It holds order and tier ONLY: a type's
 * group stays its served registry `domain`, so this table can never disagree
 * with the registry about a group.
 *
 * ## Tiers
 *
 *  - `common` (常用): always listed on a package, in this order — object,
 *    dataset · app, page, dashboard, report, form · flow · permission,
 *    position · agent, tool, skill. The AI group is drawn last of the visible
 *    groups, above the fold.
 *  - `advanced` (高级): every other type the directory lists, in one collapsed
 *    fold under the common groups, still under its own group label. That
 *    includes picklist (选项列表) and email template.
 *
 * A type with no row here is drawn in `advanced`, at the end of its group. It
 * is never invisible: `buildStudioMenu` (`studioMenuModel.ts`) applies that
 * rule when it reads this list (objectstack#37201). The one exception is a
 * type the menu draws no row for ({@link STUDIO_MENU_NO_ROW_TYPES}).
 *
 * ## Types that draw no row
 *
 * `datasource` is a listable type the menu draws no row for, in any scope
 * (ADR-0084, amended 2026-11-26, decision 12; objectstack#37920): a connection
 * is configuration bound to an environment, managed in Setup → Integrations
 * alone. The type stays registered `system`; like `field`, which the
 * directory already hides, it is a type that draws no row, so this list holds
 * no row for it either.
 *
 * ## Placements by name
 *
 * The rule that sorts a type into a tier has three tests (ADR-0084, amended
 * 2026-11-25). Where the maintainer places a type by name, the name decides,
 * and the row says so beside it. `dataset`, `position` and `form` are three
 * such rows: the rule alone would sort each of them `advanced`.
 *
 * ## Order
 *
 * `buildStudioMenu` sorts the entries of one group by the row's index in
 * {@link STUDIO_MENU_PLACEMENT} and stamps each entry with the row's tier;
 * the menu then draws each tier's entries in that order. The common rows come
 * first, in the ruled order; the advanced rows follow in the proposal's order,
 * group by group.
 *
 * ## Pins
 *
 * Three pins hold this list, all in `studioMenuPlacement.test.ts`:
 *  - the registry: against `DEFAULT_METADATA_TYPE_REGISTRY`, every type the
 *    directory can list has exactly one row unless the menu draws no row for
 *    it, and every row names a registered, listable type;
 *  - the ruled order: the rows, in order, with their tiers, as literals
 *    (ruling on #37192, and the placements by name of 2026-11-26), so a
 *    reordered or re-tiered row fails there;
 *  - ADR-0084: its type-to-group table's Order and Tier columns equal this
 *    list, group by group.
 *
 * The menu's reading of the list is pinned in `studioMenuModel.test.ts` and
 * `StudioMenu.test.tsx`.
 */

/** A type's tier in Studio's left menu. */
export type StudioMenuTier = 'common' | 'advanced';

/** One row: a metadata type and its tier. Its position in the list is its order. */
export interface StudioMenuPlacementRow {
  readonly type: string;
  readonly tier: StudioMenuTier;
}

/** Every listable metadata type, in menu order, with its tier. */
export const STUDIO_MENU_PLACEMENT: readonly StudioMenuPlacementRow[] = Object.freeze([
  // 常用 — in the ruled order.
  { type: 'object', tier: 'common' },
  // Placed by name, directly after `object`: a dataset is the semantic layer
  // that charts and an AI's data questions both read. Its schema requires one
  // object, so the rule's first test alone would sort it 高级.
  { type: 'dataset', tier: 'common' },
  { type: 'app', tier: 'common' },
  { type: 'page', tier: 'common' },
  { type: 'dashboard', tier: 'common' },
  { type: 'report', tier: 'common' },
  // Placed by name (「表单放常用」), last of the group's 常用 types and so
  // directly before `view`, the type it was carved from (ADR-0159). A form is
  // bound to one object, so the rule's first test alone would sort it 高级.
  { type: 'form', tier: 'common' },
  { type: 'flow', tier: 'common' },
  { type: 'permission', tier: 'common' },
  // Placed by name, directly after `permission`: a position is one slot per
  // name in the environment, not in the package (ADR-0150 D7), so the rule's
  // third test alone would sort it 高级.
  { type: 'position', tier: 'common' },
  { type: 'agent', tier: 'common' },
  { type: 'tool', tier: 'common' },
  { type: 'skill', tier: 'common' },
  // 高级 — data
  { type: 'picklist', tier: 'advanced' },
  { type: 'hook', tier: 'advanced' },
  { type: 'mapping', tier: 'advanced' },
  { type: 'object_extension', tier: 'advanced' },
  { type: 'seed', tier: 'advanced' },
  // Registered after the ruling (objectstack#39536): no ruling names it, so it
  // is placed as ADR-0084 item 6 places such a type — 高级, last in its group.
  { type: 'picklist_extension', tier: 'advanced' },
  // 高级 — ui
  { type: 'view', tier: 'advanced' },
  { type: 'action', tier: 'advanced' },
  // 高级 — automation
  { type: 'job', tier: 'advanced' },
  // 高级 — system (平台)
  { type: 'doc', tier: 'advanced' },
  { type: 'book', tier: 'advanced' },
  { type: 'email_template', tier: 'advanced' },
  { type: 'translation', tier: 'advanced' },
  { type: 'api', tier: 'advanced' },
  { type: 'external_catalog', tier: 'advanced' },
  // 高级 — security (访问)
  { type: 'assignment_rule', tier: 'advanced' },
  { type: 'sharing_rule', tier: 'advanced' },
  { type: 'queue', tier: 'advanced' },
  { type: 'capability', tier: 'advanced' },
  // Registered after the ruling (ADR-0168 D3.2, objectstack#41796): no ruling
  // names it, so it is placed as ADR-0084 item 6 places such a type — 高级,
  // last in its group.
  { type: 'position_extension', tier: 'advanced' },
  // Its twin for a permission set (ADR-0168 D3.3, objectstack#41797), placed the
  // same way: 高级, last in its group.
  { type: 'permission_extension', tier: 'advanced' },
  // 高级 — ai
  { type: 'ai_context', tier: 'advanced' },
  { type: 'knowledge_source', tier: 'advanced' },
] as const satisfies readonly StudioMenuPlacementRow[]);

/**
 * Listable types the menu draws no row for, in any scope (ADR-0084, amended
 * 2026-11-26, decision 12; objectstack#37920). Each has no row in
 * {@link STUDIO_MENU_PLACEMENT}; `buildStudioMenu` drops it.
 */
export const STUDIO_MENU_NO_ROW_TYPES: ReadonlySet<string> = new Set(['datasource']);
