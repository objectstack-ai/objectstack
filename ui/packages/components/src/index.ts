/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

// NOTE: Do NOT `import './index.css'` here.
//
// `index.css` is a standalone Tailwind v4 entry (`@import 'tailwindcss'`).
// In Vite library `build`, that import is extracted to `dist/index.css` and
// dropped from the JS bundle automatically — consumers explicitly load it
// via `@import '@object-ui/components/style.css'` (see README).
//
// In a pnpm monorepo dev server, however, the workspace package is resolved
// to its `src/`, so the import would be evaluated and Vite would inject a
// SECOND, partial Tailwind stylesheet (its `@source` only scans
// `packages/components/src`, missing every other package's classes). That
// second sheet is appended after the app's stylesheet, so any base utility
// it redeclares (e.g. `.inline-flex`) overrides media-query variants from
// the first sheet (e.g. `md:hidden`, `!top-14`) defined elsewhere — silently
// breaking responsive utilities and overrides used by `@object-ui/app-shell`,
// `@object-ui/auth`, etc.
//
// Apps must own the single Tailwind entrypoint and `@source`-scan every
// workspace package they consume (see `examples/console-starter/src/index.css`).
//
// We DO import `sidebar-fixes.css` below: it contains plain CSS overrides
// (no Tailwind directives) for shadcn sidebar utility classes that Tailwind
// v4 cannot compile correctly. Plain CSS is safe to inject from a workspace
// package because it doesn't trigger a second Tailwind build.
import './sidebar-fixes.css';

// Register all ObjectUI renderers (side-effects)
import './renderers'; 

// Export utils
export { cn } from './lib/utils';
export { renderChildren, renderNodeSlot, isEmptyNodeSlot } from './lib/utils';
export { cva } from 'class-variance-authority';
export { getLazyIcon, isLucideIconName, LazyIcon, toKebabIconName } from './lib/lazy-icon';

// The one "does the input method own this key?" predicate (objectstack#35996):
// the list grid and the field widgets of `@object-ui/fields` both ask it.
export { isImeKey } from './lib/ime-key';

// The page's reading direction, handed to every Radix control
// (objectstack#43897). An app mounts it once, right inside `I18nProvider`.
export { TextDirectionProvider } from './lib/text-direction';

// The inline Markdown subset `element:text` draws (objectui#12778). Exported
// because app-shell's marketplace README renderer draws its inline text with
// the same one, so both share the raw-HTML skip and the link-scheme refusal.
export { renderInlineMarkdown, RAW_HTML_OPEN_TAG, RAW_HTML_CLOSING_TAG } from './lib/inline-markdown';
export type { InlineMarkdownOptions } from './lib/inline-markdown';

// The member-action visibility gate — "did this action DECLARE a `visible` gate
// at all?", the single definition objectui#3492 established and PR #3816 /
// #3825 / #3836 applied to every member-action gate in this package and in
// `plugin-grid`. Since objectui#3850 the answer is "normalization still leaves a
// condition to evaluate" (so an empty-`source` envelope is NOT a gate, where the
// older `!= null && !== ''` counted every object), and this name is a re-export
// of core's one definition, `hasDeclaredPredicate`.
//
// Exported because the family has a member OUTSIDE these packages: app-shell's
// `DeclaredActionsBar` mounts an object's server-declared actions as plain JSX
// (no `SchemaRenderer` in front, so its own gate is the only one on that path),
// and asked truthiness — `visible: false` rendered a live Approve/Reject button
// (objectui#3835). A re-export, not a copy: five gates in three packages asking
// one question must not drift into five answers, which is exactly the shape
// objectui#3142 had to unpick for `locations` in these same files. app-shell
// already depends on this package, so the direction costs nothing new.
export { hasDeclaredVisibilityGate } from './renderers/action/visibility-gate';

// The page address that opens one of a page's own buttons (objectstack#40228):
// the console's page route provides the context from its URL; `element:button`
// answers it inside this package.
export { PageActionAddressContext } from './renderers/basic/page-action-address';
export type { PageActionAddress, PageActionRequest } from './renderers/basic/page-action-address';

// The row menu's member of that family — "does this custom row action render
// for THIS row?" — asking `hasDeclaredVisibilityGate` and then evaluating the
// row predicate fail-closed. Exported for the same reason: plugin-grid's
// `RowActionMenu` used to keep a twin of it, and the twins asked "declared?"
// with a test of their own, so a whitespace-only `visible` showed in a related
// list's toolbar and was missing from its rows (objectui#11294). One function
// in one place now serves both row menus. plugin-grid already depends on this
// package, so the direction costs nothing new.
export { isCustomRowActionVisible } from './renderers/complex/data-table';

// The reason a row action greyed out by its DECLARED `disabled` predicate gives:
// the text, the tooltip trigger a disabled button sits in, and the menu item's
// second line with its ARIA. Exported for plugin-grid's row menu item and
// inline primary button, so a `record_row` / `record_related` action gives the
// same reason on every row surface as on the record header. plugin-grid already
// depends on this package, so the direction costs nothing new.
export {
  useDisabledReason,
  DisabledReasonTrigger,
  DisabledReasonMenuLabel,
  menuItemReasonAria,
} from './renderers/action/disabled-reason';
export type { DisabledReason } from './renderers/action/disabled-reason';

// The span a page block takes in its region's 12-column grid, derived from the
// block's kind (objectui#12624). Exported so the Studio page designer's block
// card shows the span the page renderer draws, from this one table, not a copy.
export { pageBlockSpan, isPageRailRegion, PAGE_BLOCK_SPANS } from './renderers/layout/page-block-span';
export type { PageBlockSpan } from './renderers/layout/page-block-span';
// The `alert` severity -> status pair map (ADR-0167 D5), one source for the alert block and the record page banner.
export { SEVERITY_CLASSES as ALERT_SEVERITY_CLASSES } from './renderers/data-display/alert';
// The content column a page is drawn in (ADR-0167 D2, objectstack#41435): 720px,
// or 960px when the page holds a block of `PAGE_TABLE_BLOCK_TYPES`. Exported so
// the Studio page designer draws the width the page renderer draws.
export { pageColumnWidth, PAGE_TABLE_BLOCK_TYPES, PAGE_COLUMN_TYPES } from './renderers/layout/page-block-span';
export type { PageColumnWidth } from './renderers/layout/page-block-span';

// The posture of the page region a block renders in, measured by the page
// renderer (objectui#12703): `compact` when the region is narrower than half
// the page. Exported for the blocks that read it in other packages — the
// `list-view` block in `@object-ui/plugin-list` draws a short list there.
// `PageRegionPostureReset` clears it for a surface a block opens over the page
// (a drill dialog), so the list there draws in full (objectstack#36256).
export { usePageRegionPosture, PageRegionPostureReset } from './renderers/layout/page-region-posture';
export type { PageRegionPosture } from './renderers/layout/page-region-posture';

// The count channel a `page:tabs` panel opens to the blocks inside it
// (objectstack#26613): the `list-view` block in `@object-ui/plugin-list`
// reports the records its query matched, and the tab's badge shows the sum.
export { usePageTabCountReporter } from './renderers/layout/containers';

// `page:header`'s action row: a record's declared `record_page` actions
// (folded ones, `component: 'action:menu'`, into its ⋯) and the host's system actions, through the one
// resolver `page:header` draws them with (objectui#12906). Exported for the
// console's record view, which draws the row in its screen-only chrome on a
// page that declares `print`, where `page:header` is not a printable block.
export { PageHeaderActions } from './renderers/layout/containers';
// The host slot at the end of that row (objectstack#27241): the console's
// record view puts the reader's panel switches there.
export { PageHeaderTrailingContext } from './renderers/layout/page-header-trailing-context';
// The host page's own entries at the end of an `action:bar`'s one overflow
// menu (objectstack#40749): a list page's ⋮ entries join the toolbar's ⋯.
export { ActionBarHostMenuContext } from './renderers/action/action-bar';
// The host owns the page's title (objectstack#36111): the console's page route
// draws the page's name and description in its page header, so the page
// renderer draws neither, and an authored titled `page:header` draws an `h2`.
export { PageTitleHostContext } from './renderers/layout/page-title-host-context';
// The phone's host slot (objectstack#27058): the console's record page hands
// the header its bottom action bar, where the same row is drawn in its bar
// face, and the subtitle it draws when the header declares none.
export { PageHeaderPhoneContext } from './renderers/layout/page-header-phone-context';
export type { PageHeaderPhoneFace } from './renderers/layout/page-header-phone-context';
// The record's one-row header (objectstack#35593): the host bar's two slots the
// record header draws into, and the record state's tags and button group.
export { RecordHeaderBarContext, RecordHeaderStateContext } from './renderers/layout/record-header-bar-context';
export type { RecordHeaderBar, RecordHeaderGroupParts, RecordHeaderMoreMenu, RecordHeaderStageParts, RecordHeaderState, RecordHeaderTitle } from './renderers/layout/record-header-bar-context';
// The entries that header draws, reported to the host (objectstack#43809): the
// console's command palette lists a record page's own actions from it.
export { useReportDrawnHeaderActions } from './renderers/layout/record-header-drawn-actions';
export type { RecordHeaderDrawnAction, RecordHeaderDrawnActions } from './renderers/layout/record-header-drawn-actions';
export { createDrawnActionsStore, type DrawnActionsStore } from './renderers/layout/drawn-actions-store';
export { useListSelection, useReportListSelection, type ListSelection } from './renderers/layout/list-selection-actions';
export type { PageHeaderActionsProps } from './renderers/layout/containers';
// The form's host slots (objectstack#28104, objectstack#28106): the console's
// create page names the fields an AI chat draft filled, and the form marks them
// until edited; its edit page hands the changes an AI chat update proposed, and
// the form applies them as unsaved edits, marked, before → after, revertible.
export { SuggestedFieldsContext, SuggestedFieldChangesContext } from './renderers/form/suggested-fields-context';
// The form's section-list slot (objectstack#34605): a sectioned form reports
// the headings it draws, with each section's error count, and the host draws
// the section navigation from them (`@object-ui/plugin-form`).
export { FormSectionNavContext } from './renderers/form/section-nav-context';
export type { FormSectionNavItem, FormSectionNavSink } from './renderers/form/section-nav-context';
// The form's error-count slot (objectstack#47368): a host that draws the Save
// bar outside the form shows there how many fields a refused submit left to fix.
export { FormErrorCount, FormErrorCountContext } from './renderers/form/error-count';
// For a form that draws its own rows (objectstack#47471, the public form page):
// what the browser refuses in a drawn control, in the form's words, and which
// widgets report text they cannot read through `onInvalidInputChange`.
export { readControlRefusal, type ControlRefusal } from './renderers/form/native-refusal';
export { INVALID_INPUT_REPORTING_WIDGET_TYPES } from './renderers/form/form';
// The form's live values slot (objectstack#45389): the master-detail form reads
// its header as the user has it, for the line grids below it.
export { FormKeepsInputContext, FormLiveValuesContext } from './renderers/form/live-values-context';
export type { FormLiveValuesSink } from './renderers/form/live-values-context';

// The form's computed-default slot (objectstack#44589): a create form's host
// answers what the server would store for the fields left out, and the form
// shows it (`@object-ui/plugin-form`).
export { ComputedDefaultsContext } from './renderers/form/computedDefaults';
export type { ComputedDefaultsForm, ComputedDefaultsSource } from './renderers/form/computedDefaults';

// The field-face seam (objectui#13216): the slot `@object-ui/fields` fills
// with its read-face registry when it loads, so `page:header` can draw a
// declared `nameField` through its widget's face without importing that
// package (which depends on this one, so the import would close a cycle).
export { setFieldReadFaceResolver, resolveFieldReadFace } from './lib/field-face';
export type { FieldReadFace, FieldReadFaceProps, FieldReadFaceResolver } from './lib/field-face';

// Placeholder emails are never shown (ruling 7828495574): the one test every
// face reads, fields' email faces included, since fields cannot be imported
// from here.
export { isPlaceholderEmail, PLACEHOLDER_EMAIL_DOMAIN } from './lib/placeholder-email';

// THE icon-name seam (objectui#5935) — `name -> LucideIcon | null`, one
// tokeniser and one rename map for the whole repo.
//
// Exported for the same reason `hasDeclaredVisibilityGate` above is: the family
// has members outside this package. Seven modules used to hand-roll this lookup
// with THREE different tokenisers and the `Home -> House` rename on only four of
// them, so the same authored name rendered on one surface and not another —
// `app-shell`'s ActionPreview, `plugin-detail`'s RelatedList, `plugin-list`'s
// ListView and TabBar, and `plugin-view`'s ViewSwitcher now import this one.
// All five already depend on this package, so the direction costs nothing new.
//
// ⛔ Nothing about the FALLBACK is exported, because there is none to export:
// the seam returns `null` and each surface keeps its own visible fallback
// (maintainer ruling 2026-09-03, objectui#5935, option C).
export { resolveIcon } from './renderers/action/resolve-icon';

// Export placeholder registration
export { registerPlaceholders } from './renderers/placeholders';

// Export grid field-authoring context — a design surface (Studio) opts into the
// data-table "+ add field" column header by wrapping the table in the provider.
export {
  GridFieldAuthoringProvider,
  useGridFieldAuthoring,
  type GridFieldAuthoring,
} from './context/gridFieldAuthoring';

// The select-first cell model (objectstack#35684): a host opts a data-table
// into it by wrapping the table in the provider.
export {
  GridCellSelectionProvider,
  useGridCellSelection,
  type GridCellSelection,
  type GridCellFacts,
  type GridReferenceCells,
  type GridRangeRefusal,
  type GridRangeRow,
  type GridRangeWrite,
} from './context/gridCellSelection';

// The header that opens the column menu instead of sorting (objectstack#35876):
// a host opts a data-table into it by wrapping the table in the provider.
export {
  GridHeaderMenuProvider,
  useGridHeaderMenu,
  useGridColumnDescription,
} from './context/gridHeaderMenu';

// The long-text columns a host's table draws on what the others leave
// (objectstack#47644): the related list names them. Not an author's setting.
export { GridLongTextProvider } from './context/gridLongText';

// Export raw Shadcn UI components
export * from './ui';
export * from './custom';
// Named, so it takes precedence over the `Progress` the `./ui` star brings: the
// synced primitive never hands `value` to the Radix root, so assistive technology
// reads every bar as indeterminate. See `custom/progress.tsx`.
export { Progress } from './custom/progress';

// Export the notification surfaces — one per spec `displayType` (#3014).
export * from './notifications';
// Spec position → sonner position ids, shared with the console's toast bridge.
export { TOASTER_POSITIONS } from './renderers/feedback/toaster';

// Export hooks
export { useConfigDraft } from './hooks/use-config-draft';
export type { UseConfigDraftOptions, UseConfigDraftReturn } from './hooks/use-config-draft';
export { useIsMobile } from './hooks/use-mobile';
export { useIsViewportBelow } from './hooks/use-viewport-below';
export { useResizeObserver } from './hooks/use-resize-observer';
export type { ElementSize } from './hooks/use-resize-observer';
export { useRelatedCountVersion, RelatedCountStore } from './hooks/related-count-store';

// Export config panel types
export type {
  ControlType,
  ConfigField,
  ConfigSection,
  ConfigPanelSchema,
} from './types/config-panel';

// Export an init function to ensure components are registered
// This is a workaround for bundlers that might tree-shake side-effect imports
export function initializeComponents() {
  // This function exists to ensure the import side-effects above are executed
  // Simply importing this module should register all components
  return true;
}

// Debug panel (tree-shakeable — only included when imported)
export * from './dev';

// Platform share-link dialog (Notion / Figma-style "anyone with the link")
export * from './share';
