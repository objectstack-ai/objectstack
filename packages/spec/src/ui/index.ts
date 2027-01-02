// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * UI Protocol Exports
 * 
 * Presentation & Interaction
 * - App, Page, View (Grid/Kanban)
 * - Dashboard (Widgets), Report
 * - Action (Triggers)
 * - Chart (Unified Visualization Types)
 */

export * from './chart.zod';
export * from './chart-aggregate';
export * from './i18n.zod';
// `resolveI18nLabel` — the shared `I18nLabel` → `string` resolver (#6765,
// #6761 ruling B). The rule that reads an inline locale map lives here, ONCE,
// so a backend producer never has to grow a private copy of it.
export * from './i18n-label-resolver';
export * from './responsive.zod';
export * from './app.zod';
export * from './ai-chat-nav-params.zod';
export * from './app-nav-group-renamed-from';
export { navItemFiltersParamsReadNoData, navItemRecordIdDataNeedsDataSource } from './app-nav-record-id-data';
// [#42813] The places a `record:quick_actions` bar can name, as plain values; the enum over
// them is `RecordQuickActionsLocationSchema` (`./action.zod.ts`).
export { RECORD_QUICK_ACTIONS_LOCATIONS } from './action-locations';
export * from './bulk-action.zod';
export * from './view.zod';
// [#42813] Two plain values of the list view contract a list page reads before it
// draws, declared apart from the schema so a browser needs no schema for them.
export * from './list-view-default-page-size';
export * from './list-view-declared-keys';
// [#22934] Which object an aggregated `views` container binds to (moved from
// `@objectstack/metadata`, which re-exports it under the same name).
export * from './view-container-object';
// [#23015] Which object a page is the default record page of — the one
// reading the stack contract, the registry and the metadata save door judge
// "one default record page per object per deployment" by — and [#23610] the
// one refusal of `isDefault: true` on a page that reading does not place.
export { defaultRecordPageObject, misplacedDefaultPageRefusal } from './default-record-page';
// [#14556] List-view grouping is SERVER-SIDE (ruling A on objectui#7189): the
// group header aggregate query and the per-group row page, compiled from the
// view's `grouping` + column summaries + composed filter in the query AST's
// own vocabulary — the checkable half of the contract `GroupingConfigSchema`
// states in prose.
export * from './view-grouping-query';
// [#40180] The ONE grammar of an authored navigation target (what the
// console's action runner opens on a click), for a door outside this package
// that judges a target by reference: `@object-ui/types`' `row-table` row
// action. The scheme table and the sentences stay module-internal.
export { navigationTargetRefusal } from './navigation-target';
// [#5320] The assembled-manifest channel for non-container view artifacts —
// the `viewItems:` vocabulary and its producer-side partition helper.
export * from './assembled-views.zod';
export * from './dashboard.zod';
export * from './report.zod';
export * from './dataset.zod';
export * from './dataset-member-description-limit';
export * from './dataset-term';
// [#46940] Whether a grid may split a balance measure by its columns: the one
// judgement of the dataset executor, which refuses, and the authoring rule, which warns.
export * from './balance-split';
export { reportForm } from './report.metadata-form';
export { viewForm } from './view.metadata-form';
export { appForm } from './app.metadata-form';
export { dashboardForm } from './dashboard.metadata-form';
export { datasetForm } from './dataset.metadata-form';
export { actionForm } from './action.metadata-form';
export { pageForm } from './page.metadata-form';
export * from './action.zod';
// [#24814] The CLOSED scope of an action's copy — `confirmText`,
// `successMessage`, `errorMessage` — as the console's runner binds it: the
// roots the doors judge each sentence against. The slot factories stay
// package-internal.
export {
  ACTION_COPY_RECORD_ROOT,
  ACTION_CONFIRM_PARAMS_ROOT,
  ACTION_SUCCESS_RESULT_ROOT,
  ACTION_SUCCESS_TEMPLATE_ROOTS,
  ACTION_ERROR_TEMPLATE_ROOTS,
  actionConfirmTemplateRoots,
} from './action-copy-template';
// [#41301] The `${ctx.X}` scope an action `target` interpolates — the console's
// runner and the action door fill (`browserTimeZone` among it); a documented list.
export {
  ACTION_TARGET_CONTEXT_MEMBERS,
  ACTION_TARGET_CONTEXT_DESCRIPTIONS,
  isBrowserTimeZoneName,
  misspeltBrowserTimeZoneHole,
  type ActionTargetContextMember,
} from './action-target-context';
// Action-param value validation (ADR-0104 D2)
export * from './action-params.zod';
export type { ActionBodyContext, ActionContext, ActionRecordContext, ActionUser } from './action-context';
export * from './page.zod';
export * from './widget.zod';
export * from './component.zod';
export * from './component-type-vocabulary';
export * from './react-blocks';
// `theme.zod.ts` was RETIRED WHOLE by commit 35ad101bc (ADR-0049 enforce-or-remove;
// maintainer ruling 2026-08-21: 退役授权面 — `app.branding` is the one colour
// surface; objectui's ThemeEngine/ThemeContext and their unit tests are
// retained). `ThemeSchema`, its sub-blocks (`ColorPaletteSchema`,
// `TypographySchema`, `BorderRadiusSchema`, `ShadowSchema`, `ThemeModeSchema`)
// and `defineTheme` are gone with the `defineStack({ themes })` carrier key:
// the pipeline was live from the authoring gate through artifact ingest and
// stopped there — no framework package read the stored items, `theme` was
// never a registered metadata type, and nothing ever selected a theme. The
// carrier's rejection carries the prescription (stack.zod.ts `guidance`);
// upgraders get the D3 semantic entry `stack-themes-carrier-retired`.
// `notification.zod` still exports the three presentation enums
// (`NotificationType` / `NotificationSeverity` / `NotificationPosition`);
// `NotificationActionSchema` / `NotificationAction` were REMOVED at #5015 per
// ADR-0049 enforce-or-remove — no carrier key, unreachable from every metadata
// root, zero parse. See the block in that module.
export * from './notification.zod';
// `sharing.zod` still exports the LIVE `SharingConfigSchema` (carried by
// `FormViewSchema.sharing`; `rest-server.ts` gates the anonymous form routes on
// it). `EmbedConfigSchema` / `EmbedConfig` were REMOVED at #5015 per ADR-0049 —
// one file, two verdicts. See the block in that module.
export * from './sharing.zod';
// Which forms a `view` body opens to anonymous intake: the candidates half of
// the one rule `SharingConfigSchema` feeds. The server's anonymous form doors
// read these bindings through `@objectstack/metadata-core`, which re-exports
// them, and a console imports them from here instead of re-reading the keys.
export * from './anonymous-form-intake';
export * from './old-shape-form-withdrawals';
export * from './form-intake-layer';

// ---------------------------------------------------------------------------
// RETIRED in v17 (#4988, ADR-0049 enforce-or-remove): the five interaction
// config modules that used to be re-exported from here —
// `touch.zod` / `dnd.zod` / `keyboard.zod` / `animation.zod` / `offline.zod`
// (22 `z.object` sites, 32 emitted defs, 64 exported names) — were deleted with
// their reference docs.
//
// They had NO carrier key anywhere in the protocol: nothing under
// `packages/spec/src` imported them except this barrel, so no metadata document
// could reach them and no `.parse()` existed for them in objectstack, objectui
// or the example apps. What they described is RENDERER BUILT-IN BEHAVIOR
// (touch targets, drag-and-drop, focus/shortcuts, motion), not per-page author
// metadata; offline is a platform capability whose vocabulary belongs on a sync
// engine that does not exist yet. Whichever of them earns real product pull
// returns WITH its own vocabulary and its executor, the #4910 way — not by
// un-retiring a declaration.
//
// ⚠️ Do NOT re-add an `export *` here "to unblock a consumer". An exported
// schema with no consumer is read as a capability (#3950), and a precisely
// validated dead slot is the more convincing lie (#4583). Absence and survival
// are both pinned in `interaction-config-retirement.test.ts`.
// ---------------------------------------------------------------------------

// The closed expression-bindable text-key vocabulary (objectui#4795
// Direction 1, spec half — #9599): the four keys a SchemaRenderer evaluation
// memo may evaluate at a node's top level, plus the per-component carriage
// map the objectui memo consumes instead of hard-coding a twin list.
export * from './expression-bindable-text-keys.zod';

// [#12414] entry-nameability: factory return types expand to mention
// `/data`'s `FilterCondition`, which `/ui` does not re-export. Same invariant
// (maintainer ruling 2026-08-23, recorded in commit ece4dad31), same repair: re-export from the
// declaring module.
export type { FilterCondition } from '../data/filter.zod';
// [#14556] entry-nameability, the same shape one module over: the compiled
// group queries are `/data`'s `EngineAggregateOptions` / `EngineQueryOptions`,
// whose structural expansion mentions `QueryInput` (`expand` is a recursive
// map of it), which `/ui` did not re-export. Same invariant, same repair.
export type { QueryInput } from '../data/query.zod';
