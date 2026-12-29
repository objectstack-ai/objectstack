/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * How wide a page block sits in its region's 12-column block grid
 * (objectui#12624).
 *
 * The width is DERIVED from the block's kind, never authored:
 * `@objectstack/spec`'s `PageComponentSchema` declares no `span`, and on
 * `PageRegionSchema` `span` is only a refused alias of `width`. So this file
 * adds no key an author can write; it names, once, which registered block
 * types are metric tiles (3 of 12) and which are charts (6 of 12). Every other
 * type, a type this table does not name included, spans the full 12.
 *
 * The keys are the registry keys the blocks are registered under (the bare
 * key where the registration keeps one, and the namespaced key). The page
 * renderer (`RegionContent` in `./page.tsx`) and the Studio page designer's
 * block card (app-shell `PageBlockCanvas`) both read this table, so the span
 * the designer shows is the span the page draws.
 */
export type PageBlockSpan = 3 | 6 | 12;

const TILE = 3;
const CHART = 6;

/** Registered block type → its span, for the types narrower than 12. */
export const PAGE_BLOCK_SPANS: ReadonlyMap<string, 3 | 6> = new Map<string, 3 | 6>([
  // Metric / stat tiles — one number each.
  ['element:number', TILE],
  ['statistic', TILE],
  ['ui:statistic', TILE],
  ['object-metric', TILE],
  ['plugin-dashboard:object-metric', TILE],
  ['plugin-dashboard:metric', TILE],
  ['plugin-dashboard:metric-card', TILE],
  // Charts.
  ['chart', CHART],
  ['view:chart', CHART],
  ['plugin-charts:chart', CHART],
  ['object-chart', CHART],
  ['plugin-charts:object-chart', CHART],
  ['bar-chart', CHART],
  ['plugin-charts:bar-chart', CHART],
  ['chart:bar', CHART],
  ['plugin-charts:chart:bar', CHART],
]);

/**
 * The span a block of this type takes; a type the table does not name takes
 * 12. A block in a `rail` region (below) takes 12 whatever its kind: a rail is
 * a narrow column, where a fold by viewport width would squeeze a tile to a
 * sliver.
 */
export function pageBlockSpan(type: unknown, rail = false): PageBlockSpan {
  if (rail) return 12;
  return (typeof type === 'string' && PAGE_BLOCK_SPANS.get(type)) || 12;
}

/**
 * Is this region a rail — the narrow `sidebar` / `aside` column beside `main`?
 * Both are on every layout that places those slots beside `main` (no
 * template, `default`, `full-width`, `three-column`); `header-sidebar-main`
 * places only `sidebar` there (an `aside` joins `main`'s column); the
 * `dashboard` template makes every region but `header` / `footer` a grid cell,
 * so it has none. The page renderer passes the same answer structurally, by
 * the slot it places a region in.
 */
export function isPageRailRegion(regionName: unknown, template?: unknown): boolean {
  if (template === 'dashboard') return false;
  const name = typeof regionName === 'string' ? regionName.toLowerCase() : '';
  return name === 'sidebar' || (name === 'aside' && template !== 'header-sidebar-main');
}

/**
 * The span folded by breakpoint: as declared from `xl` (1280px) up; between
 * `md` (768px) and `xl` tiles take 6 and charts 12; under `md` every block
 * takes 12. LITERAL class strings so Tailwind's scanner emits them.
 */
export const PAGE_BLOCK_SPAN_CLASS: Readonly<Record<PageBlockSpan, string>> = {
  3: 'col-span-12 md:col-span-6 xl:col-span-3',
  6: 'col-span-12 xl:col-span-6',
  12: 'col-span-12',
};

/**
 * The registered block types that draw rows in columns (ADR-0167 D2,
 * objectstack#41435). A column page (`utility`, `home`, `app`) that holds one
 * of these ANYWHERE in its tree gets the 960px content column; every other
 * column page gets 720px. Like {@link PAGE_BLOCK_SPANS} it is DERIVED, never
 * authored: no page key picks the width, and the only way out of the column
 * is the existing `main` region `width: 'full'`.
 *
 * The keys are registry keys, bare and namespaced, as the registrations store
 * them. A block that draws rows in columns and is not named here gets the
 * 720px column, so a new table-like block belongs in this set;
 * `apps/console/src/__tests__/page-table-block-types-41435.test.ts` reads the
 * registry and refuses a table-like key that is neither here nor in its list
 * of blocks judged NOT to be tables (a layout `grid`, `tile-grid`, a
 * `tree-view` with no columns, the form field `field:grid`). The page
 * renderer (`PageRenderer` in `./page.tsx`) and the Studio page designer
 * (app-shell `PageBlockCanvas`) both read it through {@link pageColumnWidth}.
 */
export const PAGE_TABLE_BLOCK_TYPES: ReadonlySet<string> = new Set<string>([
  // Static tables.
  'table',
  'ui:table',
  'data-table',
  'ui:data-table',
  // Object grids and list views (a list view's default visualization is a grid).
  'object-grid',
  'plugin-grid:object-grid',
  'view:grid',
  'list-view',
  'plugin-list:list-view',
  'view:list',
  // Record blocks that draw a related object's rows in columns.
  'record:related_list',
  'record:line_items',
  // The console's product row table.
  'row-table',
  'app-shell:row-table',
  // Pivot and data tables from the dashboard plugin.
  'pivot',
  'plugin-dashboard:pivot',
  'object-pivot',
  'plugin-dashboard:object-pivot',
  'object-data-table',
  'plugin-dashboard:object-data-table',
  // An object tree draws its `fields` as flat columns beside the tree.
  'object-tree',
  'plugin-tree:object-tree',
  // An object view opens on a grid (`defaultViewType: 'grid'`).
  'object-view',
  'plugin-view:object-view',
  // A report draws its rows in columns: tabular, summary and matrix alike.
  'report',
  'plugin-report:report',
  'report-viewer',
  'plugin-report:report-viewer',
  // A timesheet is a row per record and a column per day.
  'object-timesheet',
  'plugin-timesheet:object-timesheet',
]);

/** The page types drawn in the column posture (ADR-0167 D1). */
export const PAGE_COLUMN_TYPES: ReadonlySet<string> = new Set<string>(['utility', 'home', 'app']);

/** Content-box widths of the page column, in px (ADR-0167 D2). */
export type PageColumnWidth = 720 | 960;

/**
 * Does any node in this tree draw a table? Walks every array and plain object
 * under it, so a table nested in a container, a tab's content (a hidden tab
 * included, so the column does not change width when the user switches tabs)
 * or a region's `components` all count. Bounded in depth, and safe on cycles.
 */
export function pageHoldsTable(tree: unknown): boolean {
  const seen = new Set<unknown>();
  const walk = (node: unknown, depth: number): boolean => {
    if (depth > 24 || node === null || typeof node !== 'object' || seen.has(node)) return false;
    seen.add(node);
    if (Array.isArray(node)) return node.some((n) => walk(n, depth + 1));
    const type = (node as { type?: unknown }).type;
    if (typeof type === 'string' && PAGE_TABLE_BLOCK_TYPES.has(type)) return true;
    return Object.values(node as Record<string, unknown>).some((v) => walk(v, depth + 1));
  };
  return walk((tree as { regions?: unknown })?.regions, 0) || walk((tree as { children?: unknown })?.children, 0);
}

/**
 * The content column a page is drawn in (ADR-0167 D2): 960 when a column page
 * holds a table, 720 otherwise; `null` when the page is not drawn in a column
 * — a `list` or `record` page, a source page (`kind: 'html'` / `'react'`,
 * which keeps its type's cap), or a page whose `main` region declares
 * `width: 'full'`.
 */
export function pageColumnWidth(page: {
  type?: unknown;
  pageType?: unknown;
  kind?: unknown;
  regions?: unknown;
  children?: unknown;
}): PageColumnWidth | null {
  const pageType = typeof page?.pageType === 'string' ? page.pageType : page?.type;
  if (typeof pageType !== 'string' || !PAGE_COLUMN_TYPES.has(pageType)) return null;
  if (page.kind === 'html' || page.kind === 'react') return null;
  const regions = Array.isArray(page.regions) ? (page.regions as Array<{ name?: unknown; width?: unknown }>) : [];
  const fullWidth = regions.some(
    (r) => typeof r?.name === 'string' && r.name.toLowerCase() === 'main' && r.width === 'full',
  );
  if (fullWidth) return null;
  return pageHoldsTable(page) ? 960 : 720;
}
