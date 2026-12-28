// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#16489] Object-level refinement checks are EXPORTED, one per refinement,
 * and each export IS the check its schema runs — the spec half of objectui#7715.
 *
 * Why: objectui derives its zod mirrors from a spec object's `.shape`
 * (`specFieldsExcept(SpecListViewSchema.shape, …)`; read points recorded in
 * `liveness/view.json`, row `list.appearance`). `.shape` carries the FIELDS by
 * reference and drops every check attached to the OBJECT, so at 17.3.0
 * objectui's authoring door accepted
 * `appearance.allowedVisualizations: ['calendar']` with no `calendar:` block
 * while the spec's publish door refused it. A mirror needs the rule as a
 * function it can attach, and that function must be the schema's own — never a
 * copy that can drift.
 *
 * What this file pins, per export, and what each leg proves:
 *
 *  1. PARITY over the check's whole failure matrix — every distinct failure
 *     path and the accepting path — between three runners on the SAME fixture:
 *     (a) the export called directly with a collecting ctx, (b) the schema's
 *     own check object (`_zod.def.checks[i]`) run in isolation, (c) the
 *     schema's full `safeParse`. Agreement on one bad fixture would pass a
 *     weaker copy; agreement on every path, issue for issue, does not.
 *  2. COUNT + BIJECTION — the schema carries exactly as many `custom` checks
 *     as are exported for it, and each export's issue vector over the union
 *     matrix equals exactly one check object's vector and no other's. So there
 *     is no hidden check the exports do not cover, and no export the schema
 *     does not run.
 *  3. ATTACHMENT BY IDENTIFIER — the module attaches the export by name
 *     (`.superRefine(checkX)`), read from the source, so the schema cannot be
 *     running an inline copy that merely agrees on this matrix.
 *  4. BARREL identity — `./index` (what `@objectstack/spec/ui` ships) exports
 *     the very same function object.
 *
 * What it does NOT prove, stated so nobody reads it in: reference identity
 * between the export and the check object the schema holds. zod 4.4.3's
 * `_superRefine(fn)` wraps `fn` in a closure (`ch._zod.check = payload =>
 * fn(payload.value, payload)`) and keeps no handle to `fn`, so the function
 * the schema runs is not observable through zod. Legs 2 + 3 are the
 * substitute: identical behaviour on every path, attached by the exported
 * identifier.
 *
 * The fixtures are SHAPE-VALID on purpose and the parse leg asserts it: zod 4
 * skips object-level checks when the shape itself failed, so a shape-invalid
 * fixture would make "both refuse" true for the wrong reason.
 */

import { describe, it, expect } from 'vitest';
import type { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ListViewSchema,
  ObjectListViewSchema,
  checkListViewCalendarVisualization,
  checkListViewChartBinding,
  checkListViewTimesheetBinding,
} from './view.zod';
import {
  PageSchema,
  checkPageSourceCompleteness,
  checkPageRequiresKind,
  checkPagePrintComposition,
  checkPageDefaultPlacement,
  checkPageRegionPlacement,
  checkPageRecordBindingPlacement,
  checkPageMainRegionWidth,
  checkPageRecordPlacesComponent,
} from './page.zod';
import {
  GlobalFilterSchema,
  checkGlobalFilterDateDefaultValue,
  DashboardWidgetSchema,
  checkDashboardWidgetStageOrder,
  checkDashboardWidgetMetricMeasureArity,
  checkDashboardWidgetChartMeasureArity,
  checkDashboardWidgetEmptyState,
} from './dashboard.zod';
import * as ui from './index';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/** The projection of an issue this file compares — everything a consumer keys on. */
interface IssueSig {
  code: string;
  path: string;
  message: string;
  params?: unknown;
}

interface RawIssueLike {
  code?: string;
  path?: readonly PropertyKey[];
  message?: string;
  params?: unknown;
}

const sig = (i: RawIssueLike): IssueSig => ({
  code: String(i.code),
  path: (i.path ?? []).map(String).join('.'),
  message: String(i.message),
  ...(i.params !== undefined ? { params: i.params } : {}),
});

const sorted = (issues: IssueSig[]): IssueSig[] =>
  [...issues].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

/** Any exported refinement check — `(value, ctx) => void`, whatever `value` is typed as. */
type RefinementCheck = (value: never, ctx: z.RefinementCtx) => void;

/** Leg (a): call the export directly with a collecting ctx. */
function runExport(check: RefinementCheck, value: unknown): IssueSig[] {
  const issues: RawIssueLike[] = [];
  const ctx = {
    value,
    issues,
    addIssue: (issue: string | RawIssueLike) => {
      issues.push(typeof issue === 'string' ? { code: 'custom', message: issue } : { code: 'custom', ...issue });
    },
  };
  check(value as never, ctx as unknown as z.RefinementCtx);
  return sorted(issues.map(sig));
}

interface ZodCheckLike {
  _zod: {
    def: { check: string };
    check: (payload: { value: unknown; issues: RawIssueLike[] }) => unknown;
  };
}

/** The check objects a schema actually holds — read through the lazySchema proxy. */
function checksOf(schema: unknown): ZodCheckLike[] {
  const def = (schema as { _zod: { def: { checks?: ZodCheckLike[] } } })._zod.def;
  return def.checks ?? [];
}

/** Leg (b): run ONE of the schema's own check objects in isolation. */
function runCheckObject(check: ZodCheckLike, value: unknown): IssueSig[] {
  const payload = { value, issues: [] as RawIssueLike[] };
  check._zod.check(payload);
  return sorted(payload.issues.map(sig));
}

/** Leg (c): the schema's full parse, restricted to object-level (`custom`) issues.
 *  Throws when the fixture is not shape-valid — see the header. */
function runParse(schema: { safeParse: (v: unknown) => z.ZodSafeParseResult<unknown> }, value: unknown): IssueSig[] {
  const r = schema.safeParse(value);
  if (r.success) return [];
  const foreign = r.error.issues.filter((i) => i.code !== 'custom');
  if (foreign.length > 0) {
    throw new Error(
      `fixture is not shape-valid — the object-level check never ran: ${JSON.stringify(foreign)}`,
    );
  }
  return sorted(r.error.issues.map((i) => sig(i as RawIssueLike)));
}

interface Fixture {
  label: string;
  value: Record<string, unknown>;
  /** The paths the check is expected to refuse at; `[]` is the accepting path. */
  refusesAt: string[];
}

interface ExportUnderTest {
  name: string;
  check: RefinementCheck;
  /** Every distinct failure path of THIS check, plus its accepting paths. */
  fixtures: Fixture[];
}

interface MirroredSchema {
  name: string;
  schema: { safeParse: (v: unknown) => z.ZodSafeParseResult<unknown> };
  exports: ExportUnderTest[];
  /** Fixtures that are shape-valid for this schema and exercise NONE of its checks. */
  cleanFixtures: Record<string, unknown>[];
}

/** One issue vector per runner over the union matrix — the bijection's key. */
const vectorOf = (run: (value: unknown) => IssueSig[], values: unknown[]): string =>
  JSON.stringify(values.map(run));

// ---------------------------------------------------------------------------
// Fixture matrices — one entry per distinct failure path, plus accepting paths
// ---------------------------------------------------------------------------

// [#17063] `pageMountFixtures` / `checkListViewPageMount` stood here. The check
// existed only to police the `type: 'page'` mount, and the mount was retired
// under ADR-0049 enforce-or-remove (maintainer ruling 2026-09-09 「撤」) — so the
// export, its three refusal messages and this population went with it. Nothing
// weaker replaced them: the enum refuses the value by name and `pageName` is a
// `retiredKey()` tombstone, both pinned in `view.test.ts`.

const calendarFixtures: Fixture[] = [
  {
    label: "'calendar' allowed with no `calendar:` block",
    value: { type: 'grid', columns: ['name'], appearance: { allowedVisualizations: ['grid', 'calendar'] } },
    refusesAt: ['calendar'],
  },
  {
    label: "'calendar' allowed WITH the block",
    value: {
      type: 'grid',
      columns: ['name'],
      appearance: { allowedVisualizations: ['grid', 'calendar'] },
      calendar: { startDateField: 'due_date' },
    },
    refusesAt: [],
  },
  {
    label: "a switcher without 'calendar'",
    value: { type: 'grid', columns: ['name'], appearance: { allowedVisualizations: ['grid', 'kanban'] } },
    refusesAt: [],
  },
  { label: 'an `appearance` block with no switcher', value: { type: 'grid', columns: ['name'], appearance: {} }, refusesAt: [] },
  { label: 'no `appearance` at all', value: { type: 'grid', columns: ['name'] }, refusesAt: [] },
];

// [#22491] Shape-valid on BOTH authoring doors, so no `options` bag here (the
// two refuse it by name); the bag's paths are pinned on the overlay door in
// `view-chart-binding.test.ts`. A block missing a key is a SHAPE failure, so
// it is not a fixture of this check either.
const chartBindingFixtures: Fixture[] = [
  { label: "`type: 'chart'` with no `chart` block", value: { type: 'chart', columns: ['stage'] }, refusesAt: ['chart'] },
  {
    label: "`type: 'chart'` with a block naming a dataset and a measure",
    value: { type: 'chart', columns: ['stage'], chart: { dataset: 'lead_metrics', values: ['amount_sum'] } },
    refusesAt: [],
  },
  { label: 'a block-less view of another type', value: { type: 'kanban', columns: ['stage'] }, refusesAt: [] },
];

// [#34382] The timesheet-binding check: a `type: 'timesheet'` view must
// declare its `timesheet` block; the block's own strict schema judges its keys.
const timesheetBindingFixtures: Fixture[] = [
  { label: "`type: 'timesheet'` with no `timesheet` block", value: { type: 'timesheet', columns: ['project'] }, refusesAt: ['timesheet'] },
  {
    label: "`type: 'timesheet'` with a complete block",
    value: { type: 'timesheet', columns: ['project'], timesheet: { rowFields: ['project'], dateField: 'work_date', valueField: 'hours' } },
    refusesAt: [],
  },
  { label: 'a block-less view of another type', value: { type: 'grid', columns: ['project'] }, refusesAt: [] },
];

const PAGE_BASE = { name: 'home_page', label: 'Home', type: 'home' } as const;

const pageSourceFixtures: Fixture[] = [
  { label: 'an `html` page with no `source`', value: { ...PAGE_BASE, kind: 'html' }, refusesAt: ['source'] },
  { label: 'a `react` page with a whitespace-only `source`', value: { ...PAGE_BASE, kind: 'react', source: '   ' }, refusesAt: ['source'] },
  { label: 'an `html` page with a `source`', value: { ...PAGE_BASE, kind: 'html', source: 'Card' }, refusesAt: [] },
  { label: 'a `full` page with no `source`', value: { ...PAGE_BASE, kind: 'full' }, refusesAt: [] },
  { label: 'a page with no `kind` (the `full` default)', value: { ...PAGE_BASE }, refusesAt: [] },
];

// `requires` only on the compiled kinds (#21459). A `react` page carries a
// `source` throughout so the source-completeness sibling stays silent and each
// fixture exercises THIS check alone; the kind-less fixture is the one whose
// direct call sees no `kind` while the parse sees the applied `full` default,
// so it also pins that the two read the same answer.
const pageRequiresFixtures: Fixture[] = [
  { label: '`requires` on a `react` page', value: { ...PAGE_BASE, kind: 'react', source: 'Card', requires: ['ui'] }, refusesAt: ['requires'] },
  { label: '`requires` on a `full` page', value: { ...PAGE_BASE, kind: 'full', requires: ['ui'] }, refusesAt: ['requires'] },
  { label: '`requires` on a `slotted` page', value: { ...PAGE_BASE, kind: 'slotted', requires: ['ui'] }, refusesAt: ['requires'] },
  { label: '`requires` on a page with no `kind` (the `full` default)', value: { ...PAGE_BASE, requires: ['ui'] }, refusesAt: ['requires'] },
  { label: 'an EMPTY `requires` on a `react` page — the key is refused, not its contents', value: { ...PAGE_BASE, kind: 'react', source: 'Card', requires: [] }, refusesAt: ['requires'] },
  { label: '`requires` on an `html` page', value: { ...PAGE_BASE, kind: 'html', source: 'Card', requires: ['ui'] }, refusesAt: [] },
  { label: 'a `react` page with no `requires`', value: { ...PAGE_BASE, kind: 'react', source: 'Card' }, refusesAt: [] },
];

// A print page prints exactly the blocks it authors (#22158, ruling B′ on
// #8346): `print` is refused on the kinds and types that draw blocks nobody
// authored or are no document (`list`, `utility`), and a running header or
// footer needs the region it repeats.
const PRINT_REGIONS = [
  { name: 'header', components: [{ type: 'element:text' }] },
  { name: 'main', components: [{ type: 'record:details' }] },
];
const pagePrintFixtures: Fixture[] = [
  { label: '`print` on a `slotted` page', value: { ...PAGE_BASE, kind: 'slotted', regions: PRINT_REGIONS, print: {} }, refusesAt: ['print'] },
  { label: '`print` on an `html` page with a `source`', value: { ...PAGE_BASE, kind: 'html', source: 'Card', regions: PRINT_REGIONS, print: {} }, refusesAt: ['print'] },
  { label: '`print` on a `list` page', value: { ...PAGE_BASE, type: 'list', regions: PRINT_REGIONS, print: {} }, refusesAt: ['print'] },
  { label: '`print` on a `utility` page', value: { ...PAGE_BASE, type: 'utility', regions: PRINT_REGIONS, print: {} }, refusesAt: ['print'] },
  { label: '`print` on a `full` page with no `regions`', value: { ...PAGE_BASE, print: {} }, refusesAt: ['print'] },
  { label: '`print.repeatFooter` with no `footer` region', value: { ...PAGE_BASE, regions: PRINT_REGIONS, print: { repeatHeader: true, repeatFooter: true } }, refusesAt: ['print.repeatFooter'] },
  { label: '`print` on a `full` page with `regions` and its `header` region', value: { ...PAGE_BASE, regions: PRINT_REGIONS, print: { repeatHeader: true } }, refusesAt: [] },
  { label: 'a `slotted` page with no `print`', value: { ...PAGE_BASE, kind: 'slotted' }, refusesAt: [] },
];

// [#23610] `isDefault: true` off a record page bound to an object, and a
// region the page's template does not place. No fixture here carries `print`,
// `source`, `requires`, a `details` + `tabs` pair or a component `data`, and
// every `full` record page places a component (`PLACED`), so the siblings stay
// silent and each row exercises ONE check alone. `kind` and `template` are
// left out on the default rows on purpose: a direct call sees neither while
// the parse sees the applied `full` / `default` defaults.
const PLACED = [{ name: 'main', components: [{ type: 'record:details' }] }];
const pageDefaultPlacementFixtures: Fixture[] = [
  { label: '`isDefault: true` on a `home` page', value: { ...PAGE_BASE, isDefault: true }, refusesAt: ['isDefault'] },
  { label: '`isDefault: true` on a `list` page', value: { ...PAGE_BASE, type: 'list', isDefault: true }, refusesAt: ['isDefault'] },
  { label: '`isDefault: true` on a record page bound to no object', value: { ...PAGE_BASE, type: 'record', isDefault: true, regions: PLACED }, refusesAt: ['isDefault'] },
  { label: '`isDefault: true` on a page with no `type` (the `record` default) and no object', value: { name: 'untyped_page', label: 'Untyped', isDefault: true, regions: PLACED }, refusesAt: ['isDefault'] },
  { label: '`isDefault: true` on a record page bound to an object', value: { ...PAGE_BASE, type: 'record', object: 'account', isDefault: true, regions: PLACED }, refusesAt: [] },
  { label: '`isDefault: false` on a `home` page', value: { ...PAGE_BASE, isDefault: false }, refusesAt: [] },
  { label: 'a `home` page with no `isDefault`', value: { ...PAGE_BASE }, refusesAt: [] },
];

const region = (name: string, width?: string) => ({ name, ...(width ? { width } : {}), components: [] });
const pageRegionPlacementFixtures: Fixture[] = [
  {
    label: '`left_sidebar` and `right_sidebar` on `three-column`',
    value: { ...PAGE_BASE, template: 'three-column', regions: [region('header'), region('left_sidebar', 'small'), region('main'), region('right_sidebar', 'medium')] },
    refusesAt: ['regions.1.name', 'regions.3.name'],
  },
  { label: '`content` on a page with no `template` (the `default` default)', value: { ...PAGE_BASE, regions: [region('content')] }, refusesAt: ['regions.0.name'] },
  { label: '`aside` on `header-sidebar-main`', value: { ...PAGE_BASE, template: 'header-sidebar-main', regions: [region('main'), region('aside')] }, refusesAt: ['regions.1.name'] },
  { label: 'the five slots on `default`', value: { ...PAGE_BASE, template: 'default', regions: ['header', 'sidebar', 'main', 'aside', 'footer'].map((n) => region(n)) }, refusesAt: [] },
  { label: 'a slot name in another case (`Main`) — the renderer matches case-insensitively', value: { ...PAGE_BASE, regions: [region('Main')] }, refusesAt: [] },
  { label: 'any name on `dashboard` — its open grid', value: { ...PAGE_BASE, template: 'dashboard', regions: [region('header'), region('kpis'), region('pipeline')] }, refusesAt: [] },
  { label: 'a second `main` on the `default` default — not drawn at all', value: { ...PAGE_BASE, regions: [region('main'), region('MAIN')] }, refusesAt: ['regions.1.name'] },
  { label: 'a second `header` on `dashboard`, beside two `kpis` cells', value: { ...PAGE_BASE, template: 'dashboard', regions: [region('header'), region('kpis'), region('kpis'), region('header')] }, refusesAt: ['regions.3.name'] },
  { label: 'an unplaced name on a `slotted` page — it renders its slots, not its regions', value: { ...PAGE_BASE, type: 'record', object: 'account', kind: 'slotted', regions: [region('left_sidebar')] }, refusesAt: [] },
];

// A region named `main` takes only `width: 'full'`; every other region keeps
// its widths. No fixture here names a region its template does not place, so
// the placement check stays silent and each row exercises this check alone.
const pageMainRegionWidthFixtures: Fixture[] = [
  { label: '`large` on the `main` of a `three-column` page', value: { ...PAGE_BASE, template: 'three-column', regions: [region('sidebar', 'small'), region('main', 'large')] }, refusesAt: ['regions.1.width'] },
  { label: '`small` on `Main` — the renderer matches case-insensitively', value: { ...PAGE_BASE, regions: [region('Main', 'small')] }, refusesAt: ['regions.0.width'] },
  { label: '`medium` on the `main` cell of a `dashboard` page', value: { ...PAGE_BASE, template: 'dashboard', regions: [region('main', 'medium')] }, refusesAt: ['regions.0.width'] },
  { label: '`medium` on the `main` of a `slotted` page — no layout reads it on any kind', value: { ...PAGE_BASE, type: 'record', object: 'account', kind: 'slotted', regions: [region('main', 'medium')] }, refusesAt: ['regions.0.width'] },
  { label: '`full` on `main` — the one width it takes, page-wide', value: { ...PAGE_BASE, regions: [region('main', 'full')] }, refusesAt: [] },
  { label: '`large` on `header` and `aside` — the rule is `main`\'s alone', value: { ...PAGE_BASE, template: 'three-column', regions: [region('header', 'large'), region('main'), region('aside', 'large')] }, refusesAt: [] },
];

const ORG_ROW = { object: 'sys_organization', sort: [{ field: 'created_at', order: 'asc' }] } as const;
const pageRecordBindingPlacementFixtures: Fixture[] = [
  { label: 'a `record` binding on an `app` page', value: { ...PAGE_BASE, type: 'app', record: ORG_ROW }, refusesAt: [] },
  { label: 'an `app` page with no `record` binding', value: { ...PAGE_BASE, type: 'app' }, refusesAt: [] },
  { label: 'a `record` binding on a `home` page', value: { ...PAGE_BASE, record: ORG_ROW }, refusesAt: ['record'] },
  { label: 'a `record` binding on a record page — its row is the record it opens', value: { ...PAGE_BASE, type: 'record', object: 'account', record: ORG_ROW, regions: PLACED }, refusesAt: ['record'] },
  { label: 'a `record` binding on a page with no `type` (the `record` default)', value: { name: 'untyped_page', label: 'Untyped', record: ORG_ROW, regions: PLACED }, refusesAt: ['record'] },
  { label: 'a `record` binding on a `list` page', value: { ...PAGE_BASE, type: 'list', record: ORG_ROW }, refusesAt: ['record'] },
];

// A `full` record page draws only the components its regions place, so one
// that places none is refused at `regions`. The `kind: 'html'` row carries a
// `source`, so the source-completeness sibling stays silent; no row names a
// region its template does not place.
const pageRecordPlacesComponentFixtures: Fixture[] = [
  { label: 'a record page with no `regions`', value: { ...PAGE_BASE, type: 'record', object: 'account' }, refusesAt: ['regions'] },
  { label: 'a page with no `type` (the `record` default) and no `regions`', value: { name: 'untyped_page', label: 'Untyped' }, refusesAt: ['regions'] },
  { label: 'a record page whose regions hold no component', value: { ...PAGE_BASE, type: 'record', regions: [region('header'), region('main')] }, refusesAt: ['regions'] },
  { label: 'a record page placing one component', value: { ...PAGE_BASE, type: 'record', regions: PLACED }, refusesAt: [] },
  { label: 'a `slotted` record page with no regions — it draws the synthesized default', value: { ...PAGE_BASE, type: 'record', kind: 'slotted' }, refusesAt: [] },
  { label: 'an `html` record page with no regions — it draws its `source`', value: { ...PAGE_BASE, type: 'record', kind: 'html', source: 'Card' }, refusesAt: [] },
  { label: 'a `home` page with no regions — it draws its label as the heading', value: { ...PAGE_BASE }, refusesAt: [] },
  { label: 'an `app` page whose regions hold no component', value: { ...PAGE_BASE, type: 'app', regions: [region('main')] }, refusesAt: [] },
  { label: 'a record page bound to an object, carrying an `interfaceConfig.source` — the record view does not read it', value: { ...PAGE_BASE, type: 'record', object: 'account', interfaceConfig: { source: 'account' } }, refusesAt: ['regions'] },
  { label: 'a page with no `type` and no `object` carrying an `interfaceConfig.source` — the page route draws it as an interface list', value: { name: 'open_cases', label: 'Open cases', interfaceConfig: { source: 'case' } }, refusesAt: [] },
];

const DATE_FILTER = { field: 'created_at', type: 'date' } as const;

const dateDefaultFixtures: Fixture[] = [
  { label: 'an unknown preset name', value: { ...DATE_FILTER, defaultValue: 'last_7_dayz' }, refusesAt: ['defaultValue'] },
  { label: 'a number', value: { ...DATE_FILTER, defaultValue: 42 }, refusesAt: ['defaultValue'] },
  { label: 'a boolean', value: { ...DATE_FILTER, defaultValue: true }, refusesAt: ['defaultValue'] },
  { label: 'a wrapped token that is not a macro', value: { ...DATE_FILTER, defaultValue: '{not_a_macro}' }, refusesAt: ['defaultValue'] },
  { label: 'a preset name', value: { ...DATE_FILTER, defaultValue: 'last_7_days' }, refusesAt: [] },
  { label: 'an ISO date', value: { ...DATE_FILTER, defaultValue: '2026-01-15' }, refusesAt: [] },
  { label: 'an ISO date-time', value: { ...DATE_FILTER, defaultValue: '2026-01-15T08:30:00Z' }, refusesAt: [] },
  { label: 'a date-macro token', value: { ...DATE_FILTER, defaultValue: '{today}' }, refusesAt: [] },
  { label: 'no `defaultValue`', value: { ...DATE_FILTER }, refusesAt: [] },
  { label: 'a non-date filter with the bad spelling', value: { field: 'period', type: 'select', defaultValue: 'last_7_dayz' }, refusesAt: [] },
];

/**
 * The widget base every stage-order fixture builds on — shape-valid on purpose
 * (`id` two characters or more, a `dataset`, at least one `values` member), for
 * the reason the file header gives: zod 4 skips object-level checks when the
 * shape itself failed, so a shape-invalid fixture would make "refused" true for
 * the wrong reason.
 */
const WIDGET = { id: 'stage_widget', dataset: 'contracts', dimensions: ['status'], values: ['count'] } as const;

const stageOrderFixtures: Fixture[] = [
  {
    label: '`stageOrder` on a widget type that does not read it',
    value: { ...WIDGET, type: 'horizontal-bar', options: { stageOrder: ['draft', 'approved'] } },
    refusesAt: ['options.stageOrder'],
  },
  {
    label: '`stageOrder` on a second non-funnel type — the message interpolates, the check does not',
    value: { ...WIDGET, type: 'pie', options: { stageOrder: ['draft'] } },
    refusesAt: ['options.stageOrder'],
  },
  {
    label: '`stageOrder` on a widget that declares NO type (the `metric` default)',
    value: { ...WIDGET, options: { stageOrder: ['draft'] } },
    refusesAt: ['options.stageOrder'],
  },
  {
    label: '`stageOrder` on the one type that reads it',
    value: { ...WIDGET, type: 'funnel', options: { stageOrder: ['draft', 'approved'] } },
    refusesAt: [],
  },
  {
    label: 'a non-funnel carrying the SIBLING options, which every type reads',
    value: { ...WIDGET, type: 'horizontal-bar', options: { sortBy: 'count', sortOrder: 'desc', limit: 10 } },
    refusesAt: [],
  },
  { label: 'a non-funnel with no `options` at all', value: { ...WIDGET, type: 'horizontal-bar' }, refusesAt: [] },
];

/**
 * objectui#8894 ruling D — the metric FAMILY takes exactly one measure.
 *
 * Shape-valid like every fixture here, and deliberately carrying NO
 * `options.stageOrder`: the two checks on this door must be separable, and leg
 * 2's bijection is only discriminating if each export's issue vector over the
 * union matrix is its own.
 *
 * ⛔ No `values: []` fixture: the empty array is refused by the field's own
 * `.min(1)` (`too_small`, not `custom`), so it is not shape-valid and `runParse`
 * refuses to judge it — the accompanying pin lives in `dashboard.test.ts`, where
 * the field-level verdict can be read directly.
 */
const metricMeasureArityFixtures: Fixture[] = [
  {
    label: 'three measures on a `metric` tile',
    value: { ...WIDGET, type: 'metric', values: ['amount_sum', 'count', 'avg_days'] },
    refusesAt: ['values'],
  },
  {
    label: 'two measures on a `kpi` — the message interpolates, the family does not',
    value: { ...WIDGET, type: 'kpi', values: ['amount_sum', 'count'] },
    refusesAt: ['values'],
  },
  {
    label: 'two measures on a `gauge`',
    value: { ...WIDGET, type: 'gauge', values: ['amount_sum', 'count'] },
    refusesAt: ['values'],
  },
  {
    label: 'two measures on a `solid-gauge`',
    value: { ...WIDGET, type: 'solid-gauge', values: ['amount_sum', 'count'] },
    refusesAt: ['values'],
  },
  {
    label: 'two measures on a `bullet`',
    value: { ...WIDGET, type: 'bullet', values: ['amount_sum', 'count'] },
    refusesAt: ['values'],
  },
  {
    label: 'two measures on a widget that declares NO type (the `metric` default)',
    value: { ...WIDGET, values: ['amount_sum', 'count'] },
    refusesAt: ['values'],
  },
  {
    label: 'ONE measure on a `metric` — the legal single-value tile',
    value: { ...WIDGET, type: 'metric', values: ['amount_sum'] },
    refusesAt: [],
  },
  {
    label: 'three measures on a `bar` — the non-metric families are untouched',
    value: { ...WIDGET, type: 'bar', values: ['amount_sum', 'count', 'avg_days'] },
    refusesAt: [],
  },
  {
    label: 'three measures on a `table` — likewise',
    value: { ...WIDGET, type: 'table', values: ['amount_sum', 'count', 'avg_days'] },
    refusesAt: [],
  },
];

/**
 * objectui#8894 ruling D's principle on the chart families — a widget with NO
 * dimension takes two or more measures only on a type in
 * `DASHBOARD_WIDGET_MULTI_MEASURE_TYPES` (the dimensionless arm), and a
 * single-series type — `pie` / `donut` / `funnel` / `treemap` / `sankey` —
 * takes one WITH a dimension too (the single-series arm, #21293).
 *
 * Its own base, WITHOUT `dimensions`: `WIDGET` above carries one, and the
 * dimension is the variable this check turns. No stage-order or metric fixture
 * reaches it (every one of those carries one measure, or a metric-family type),
 * and no fixture here carries `options.stageOrder`, which keeps the three
 * exports' vectors separable for leg 2's bijection. The two metric-family rows
 * are ACCEPTING paths of THIS export: that refusal is the sibling's, and the
 * parse leg reads it from the sibling's direct call.
 */
const DIMLESS_WIDGET = { id: 'stage_widget', dataset: 'contracts' } as const;

/** `emptyState` is refused where the widget draws one number. */
const EMPTY_STATE = { title: 'Nothing has to be counted again' };
const emptyStateFixtures: Fixture[] = [
  ...(['metric', 'kpi', 'gauge', 'solid-gauge', 'bullet'] as const).map((type) => ({
    label: `an \`emptyState\` on a \`${type}\`, dimension or not`,
    value: { ...DIMLESS_WIDGET, type, dimensions: ['status'], values: ['count'], emptyState: EMPTY_STATE },
    refusesAt: ['emptyState'],
  })),
  {
    label: 'an `emptyState` on a dimensionless `table` with one measure',
    value: { ...DIMLESS_WIDGET, type: 'table', values: ['count'], emptyState: EMPTY_STATE },
    refusesAt: ['emptyState'],
  },
  {
    label: 'an `emptyState` on a `bar` whose `dimensions` is an EMPTY array',
    value: { ...DIMLESS_WIDGET, type: 'bar', dimensions: [], values: ['count'], emptyState: EMPTY_STATE },
    refusesAt: ['emptyState'],
  },
  {
    label: 'an `emptyState` on a dimensionless `table` with two measures',
    value: { ...DIMLESS_WIDGET, type: 'table', values: ['count', 'amount'], emptyState: EMPTY_STATE },
    refusesAt: [],
  },
  {
    label: 'an `emptyState` on a `table` WITH a dimension',
    value: { ...DIMLESS_WIDGET, type: 'table', dimensions: ['status'], values: ['count'], emptyState: EMPTY_STATE },
    refusesAt: [],
  },
  {
    label: 'a `metric` that declares none',
    value: { ...DIMLESS_WIDGET, type: 'metric', values: ['count'] },
    refusesAt: [],
  },
];

const chartMeasureArityFixtures: Fixture[] = [
  ...(['pie', 'donut', 'funnel', 'scatter', 'radar', 'treemap', 'sankey'] as const).map((type) => ({
    label: `two measures on a dimensionless \`${type}\``,
    value: { ...DIMLESS_WIDGET, type, values: ['amount_sum', 'count'] },
    refusesAt: ['values'],
  })),
  {
    label: 'three measures on a `donut` whose `dimensions` is an EMPTY array',
    value: { ...DIMLESS_WIDGET, type: 'donut', dimensions: [], values: ['amount_sum', 'count', 'avg_days'] },
    refusesAt: ['values'],
  },
  // [#21293] This row read "out of this rule" and accepted until the
  // single-series arm landed; it is that arm's subject now, and the two types
  // the ruling left out are the accepting rows beside it.
  ...(['pie', 'donut', 'funnel', 'treemap', 'sankey'] as const).map((type) => ({
    label: `two measures on a \`${type}\` WITH a dimension — the single-series arm`,
    value: { ...DIMLESS_WIDGET, type, dimensions: ['status'], values: ['amount_sum', 'count'] },
    refusesAt: ['values'],
  })),
  {
    label: 'two measures on a `scatter` WITH a dimension — outside the single-series arm',
    value: { ...DIMLESS_WIDGET, type: 'scatter', dimensions: ['status'], values: ['amount_sum', 'count'] },
    refusesAt: [],
  },
  {
    label: 'two measures on a `radar` WITH a dimension — likewise',
    value: { ...DIMLESS_WIDGET, type: 'radar', dimensions: ['status'], values: ['amount_sum', 'count'] },
    refusesAt: [],
  },
  {
    label: 'ONE measure on a `pie` WITH a dimension',
    value: { ...DIMLESS_WIDGET, type: 'pie', dimensions: ['status'], values: ['amount_sum'] },
    refusesAt: [],
  },
  {
    label: 'ONE measure on a dimensionless `pie`',
    value: { ...DIMLESS_WIDGET, type: 'pie', values: ['amount_sum'] },
    refusesAt: [],
  },
  {
    label: 'three measures on a dimensionless `table` — in the multi-measure set',
    value: { ...DIMLESS_WIDGET, type: 'table', values: ['amount_sum', 'count', 'avg_days'] },
    refusesAt: [],
  },
  {
    label: 'three measures on a dimensionless `horizontal-bar` — likewise',
    value: { ...DIMLESS_WIDGET, type: 'horizontal-bar', values: ['amount_sum', 'count', 'avg_days'] },
    refusesAt: [],
  },
  {
    label: 'two measures on a dimensionless `metric` — the sibling\'s refusal, not this one\'s',
    value: { ...DIMLESS_WIDGET, type: 'metric', values: ['amount_sum', 'count'] },
    refusesAt: [],
  },
  {
    label: 'two measures on a dimensionless widget that declares NO type (the `metric` default)',
    value: { ...DIMLESS_WIDGET, values: ['amount_sum', 'count'] },
    refusesAt: [],
  },
];

// ---------------------------------------------------------------------------
// The population — every mirrored spec object that carries an object-level check
// ---------------------------------------------------------------------------

const listViewExports: ExportUnderTest[] = [
  { name: 'checkListViewCalendarVisualization', check: checkListViewCalendarVisualization, fixtures: calendarFixtures },
  { name: 'checkListViewChartBinding', check: checkListViewChartBinding, fixtures: chartBindingFixtures },
  { name: 'checkListViewTimesheetBinding', check: checkListViewTimesheetBinding, fixtures: timesheetBindingFixtures },
];

const MIRRORED: MirroredSchema[] = [
  { name: 'ListViewSchema', schema: ListViewSchema, exports: listViewExports, cleanFixtures: [{ type: 'grid', columns: ['name'] }] },
  // `objects[].listViews.*` re-attaches the same check (zod 4 refuses
  // `.omit()` on a refined object, so the door cannot inherit it). Pinned
  // here too so a second copy cannot appear at the ADR-0047 authoring door.
  { name: 'ObjectListViewSchema', schema: ObjectListViewSchema, exports: listViewExports, cleanFixtures: [{ type: 'grid', columns: ['name'] }] },
  {
    name: 'PageSchema',
    schema: PageSchema,
    exports: [
      { name: 'checkPageSourceCompleteness', check: checkPageSourceCompleteness, fixtures: pageSourceFixtures },
      { name: 'checkPageRequiresKind', check: checkPageRequiresKind, fixtures: pageRequiresFixtures },
      { name: 'checkPagePrintComposition', check: checkPagePrintComposition, fixtures: pagePrintFixtures },
      { name: 'checkPageDefaultPlacement', check: checkPageDefaultPlacement, fixtures: pageDefaultPlacementFixtures },
      { name: 'checkPageRegionPlacement', check: checkPageRegionPlacement, fixtures: pageRegionPlacementFixtures },
      { name: 'checkPageRecordBindingPlacement', check: checkPageRecordBindingPlacement, fixtures: pageRecordBindingPlacementFixtures },
      { name: 'checkPageMainRegionWidth', check: checkPageMainRegionWidth, fixtures: pageMainRegionWidthFixtures },
      { name: 'checkPageRecordPlacesComponent', check: checkPageRecordPlacesComponent, fixtures: pageRecordPlacesComponentFixtures },
    ],
    cleanFixtures: [{ ...PAGE_BASE }],
  },
  {
    name: 'GlobalFilterSchema',
    schema: GlobalFilterSchema,
    exports: [{ name: 'checkGlobalFilterDateDefaultValue', check: checkGlobalFilterDateDefaultValue, fixtures: dateDefaultFixtures }],
    cleanFixtures: [{ field: 'created_at', type: 'date' }],
  },
  // `dashboard.widgets[]` is mirrored the same way and for the same reason, so
  // the ADR-0049 `stageOrder` type gate belongs in this catalogue: objectui
  // builds its own `DashboardWidgetSchema` from
  // `specFieldsExcept(SpecDashboardWidgetSchema.shape, …)` (read point recorded
  // in `liveness/dashboard.json`, row `widgets`) — a `.shape` spread,
  // which carries the FIELDS and drops every object-level check. That mirror
  // re-attaches none of these exports today, which is a live gap recorded on
  // the check's own docblock rather than a reason to leave the export
  // uncatalogued: an export nothing pins here can drift away from the rule the
  // door runs, and then a mirror that DOES re-attach it re-attaches the drift.
  {
    name: 'DashboardWidgetSchema',
    schema: DashboardWidgetSchema,
    exports: [
      { name: 'checkDashboardWidgetStageOrder', check: checkDashboardWidgetStageOrder, fixtures: stageOrderFixtures },
      {
        name: 'checkDashboardWidgetMetricMeasureArity',
        check: checkDashboardWidgetMetricMeasureArity,
        fixtures: metricMeasureArityFixtures,
      },
      {
        name: 'checkDashboardWidgetChartMeasureArity',
        check: checkDashboardWidgetChartMeasureArity,
        fixtures: chartMeasureArityFixtures,
      },
      { name: 'checkDashboardWidgetEmptyState', check: checkDashboardWidgetEmptyState, fixtures: emptyStateFixtures },
    ],
    cleanFixtures: [{ ...WIDGET, type: 'horizontal-bar' }],
  },
];

// ---------------------------------------------------------------------------
// Leg 1 — parity on every fixture, per export, per door
// ---------------------------------------------------------------------------

describe.each(MIRRORED)('$name — parity between the exported checks and the schema', ({ schema, exports }) => {
  const unionMatrix = exports.flatMap((e) => e.fixtures.map((f) => f.value));

  describe.each(exports)('$name', ({ check, fixtures }) => {
    it.each(fixtures)('$label — the direct call refuses at exactly the declared paths', ({ value, refusesAt }) => {
      const direct = runExport(check, value);
      expect(direct.map((i) => i.path).sort()).toEqual([...refusesAt].sort());
      for (const issue of direct) expect(issue.code).toBe('custom');
    });

    it.each(fixtures)('$label — the schema parse and the direct call agree issue for issue', ({ value }) => {
      // The parse runs EVERY check on the object; the other exports' issues on
      // this fixture are subtracted so the comparison is about THIS export.
      const others = exports.filter((e) => e.check !== check);
      const expected = sorted([
        ...runExport(check, value),
        ...others.flatMap((o) => runExport(o.check, value)),
      ]);
      expect(runParse(schema, value)).toEqual(expected);
    });
  });

  // Leg 2 — count + bijection.
  it('carries exactly one `custom` check per export, and no other check', () => {
    const checks = checksOf(schema);
    expect(checks.map((c) => c._zod.def.check)).toEqual(exports.map(() => 'custom'));
  });

  it('each export is behaviourally identical to exactly ONE of the checks the schema holds (a bijection over the union matrix)', () => {
    const checks = checksOf(schema);
    const exportVectors = exports.map((e) => vectorOf((v) => runExport(e.check, v), unionMatrix));
    const checkVectors = checks.map((c) => vectorOf((v) => runCheckObject(c, v), unionMatrix));

    // Every export vector appears among the check vectors exactly once, and
    // vice versa — the two multisets are equal.
    expect([...checkVectors].sort()).toEqual([...exportVectors].sort());
    // …and the matching is discriminating: no two exports collapse to the same
    // vector, or "exactly one" would be vacuous.
    expect(new Set(exportVectors).size).toBe(exports.length);
    // No export is a no-op on its own matrix (a vector of all-empty issue lists
    // would match any dead check).
    for (const [i, e] of exports.entries()) {
      expect(exportVectors[i], `${e.name} refuses nothing on its own matrix`).not.toBe(
        vectorOf(() => [], unionMatrix),
      );
    }
  });

  it('accepts its clean fixtures — the export is additive, the accept set did not move', () => {
    for (const value of MIRRORED.find((m) => m.schema === schema)!.cleanFixtures) {
      expect(runParse(schema, value)).toEqual([]);
      for (const e of exports) expect(runExport(e.check, value)).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------
// Leg 3 — attached by identifier, in the module that declares the schema
// ---------------------------------------------------------------------------

describe('each schema attaches its export BY IDENTIFIER — no inline copy', () => {
  const read = (file: string) => fs.readFileSync(path.join(HERE, file), 'utf8');
  // An attachment is a CODE line that begins (after indentation) with
  // `.superRefine(name)` — every door chains the check on its own line. A
  // docblock that names the same spelling as guidance for a mirror sits on a
  // ` * ` line and is not counted, so no comment handling is needed here.
  const attachments = (src: string, name: string): number =>
    src.match(new RegExp(`^[ \\t]*\\.superRefine\\(${name}\\)`, 'gm'))?.length ?? 0;

  // …and a NAME is only a sound key for that count if the module declares it exactly
  // once. `attachments()` and the `toContain` lines below both key on the spelling:
  // a second, shadowing binding of the same name — a local `function checkX` inside
  // another function, say — satisfies every one of them while the door chains a
  // different function object, and if it happened to agree on the fixture matrix it
  // would satisfy leg 2 as well. Measured on the diff that added this (commit
  // b37f0b1767): four names, one declaration each — so this closes a residual hole
  // in the pin; no live shadowing existed to fix. It must stay green.
  const declarations = (src: string, name: string): number =>
    src.match(new RegExp(`^\\s*(export )?function ${name}\\b`, 'gm'))?.length ?? 0;

  it('view.zod.ts declares the exports and chains them onto ListViewShapeSchema for ListViewSchema', () => {
    const src = read('view.zod.ts');
    expect(src).toContain('export function checkListViewCalendarVisualization(');
    // Exactly one declaration — the count below keys on this name.
    expect(declarations(src, 'checkListViewCalendarVisualization')).toBe(1);
    // The mirrored door, exactly: shape → calendar check.
    expect(src).toMatch(
      /ListViewShapeSchema\s*\.superRefine\(checkListViewCalendarVisualization\)/,
    );
    // Three doors (authoring terminal, `objects[].listViews.*`, the flattened
    // overlay) attach the check — `viewDoorsCarryingObjectLevelChecks` in
    // view.test.ts pins the behaviour; this pins that every attachment is the
    // export, by name, and none is an inline copy.
    expect(attachments(src, 'checkListViewCalendarVisualization')).toBe(3);
    // [#22491] The chart-binding check: declared once, chained after the
    // calendar check at the same three doors.
    expect(src).toContain('export function checkListViewChartBinding(');
    expect(declarations(src, 'checkListViewChartBinding')).toBe(1);
    expect(src).toMatch(
      /ListViewShapeSchema\s*\.superRefine\(checkListViewCalendarVisualization\)\s*\.superRefine\(checkListViewChartBinding\)/,
    );
    expect(attachments(src, 'checkListViewChartBinding')).toBe(3);
    // [#34382] The timesheet-binding check: declared once, chained after the
    // chart-binding check at the same three doors.
    expect(src).toContain('export function checkListViewTimesheetBinding(');
    expect(declarations(src, 'checkListViewTimesheetBinding')).toBe(1);
    expect(src).toMatch(
      /\.superRefine\(checkListViewChartBinding\)\s*\.superRefine\(checkListViewTimesheetBinding\)/,
    );
    expect(attachments(src, 'checkListViewTimesheetBinding')).toBe(3);
    // [#17063] `checkListViewPageMount` was retired with the `type: 'page'`
    // mount it policed, so neither a declaration nor an attachment of it may
    // return: a re-attachment would be a check with no rule left to enforce.
    // Counted, not `toContain`-ed — the file's own tombstone docblock names the
    // retired check in prose on purpose, and a mention is not a relapse.
    expect(declarations(src, 'checkListViewPageMount')).toBe(0);
    expect(attachments(src, 'checkListViewPageMount')).toBe(0);
  });

  it('page.zod.ts declares seven of the eight exports, and attaches all eight to PageSchema', () => {
    const src = read('page.zod.ts');
    for (const name of ['checkPageSourceCompleteness', 'checkPageRequiresKind', 'checkPagePrintComposition', 'checkPageDefaultPlacement', 'checkPageRegionPlacement', 'checkPageRecordBindingPlacement', 'checkPageMainRegionWidth']) {
      expect(src).toContain(`export function ${name}(`);
      expect(declarations(src, name)).toBe(1);
      expect(attachments(src, name)).toBe(1);
    }
    // [#40029] The eighth is declared once in the zod-free module the console's
    // first load reads, and page.zod.ts imports it and attaches it by identifier,
    // so it declares no copy of its own.
    const zodFree = read('page-record-places-component.ts');
    expect(zodFree).toContain('export function checkPageRecordPlacesComponent(');
    expect(declarations(zodFree, 'checkPageRecordPlacesComponent')).toBe(1);
    expect(declarations(src, 'checkPageRecordPlacesComponent')).toBe(0);
    expect(attachments(src, 'checkPageRecordPlacesComponent')).toBe(1);
    // `checkPageComponentViewData` was deleted once `validateComponentProps`
    // judged a page component's `properties` at the save door too: one
    // operation, one implementation, the props rule's. A re-attachment would be
    // a second judge of the same bag.
    expect(declarations(src, 'checkPageComponentViewData')).toBe(0);
    expect(attachments(src, 'checkPageComponentViewData')).toBe(0);
    // `checkPageSlotPair` left with the `tabs` slot it paired with `details`
    // (#27053): with no `tabs` slot there is no pair to refuse, and a
    // re-attachment would be a check with no rule left to enforce.
    expect(declarations(src, 'checkPageSlotPair')).toBe(0);
    expect(attachments(src, 'checkPageSlotPair')).toBe(0);
  });

  it('dashboard.zod.ts declares the export and attaches it to GlobalFilterSchema', () => {
    const src = read('dashboard.zod.ts');
    expect(src).toContain('export function checkGlobalFilterDateDefaultValue(');
    expect(declarations(src, 'checkGlobalFilterDateDefaultValue')).toBe(1);
    expect(attachments(src, 'checkGlobalFilterDateDefaultValue')).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Leg 4 — the barrel ships the same function objects, one per refinement
// ---------------------------------------------------------------------------

describe('`./index` (the `@objectstack/spec/ui` surface) exports the same function objects', () => {
  // NOT the full export list: the four widget checks —
  // `checkDashboardWidgetStageOrder`,
  // `checkDashboardWidgetMetricMeasureArity`,
  // `checkDashboardWidgetChartMeasureArity` and
  // `checkDashboardWidgetEmptyState` — are catalogued in `MIRRORED`
  // above (legs 1-2) and carry their own legs 3-4 — barrel identity and
  // attached-by-identifier — beside the schema they guard, in
  // `dashboard.test.ts`. Read this `it.each` as the rows that live here, not as
  // an enumeration of every exported refinement.
  it.each([
    ['checkListViewCalendarVisualization', checkListViewCalendarVisualization],
    ['checkListViewChartBinding', checkListViewChartBinding],
    ['checkListViewTimesheetBinding', checkListViewTimesheetBinding],
    ['checkPageSourceCompleteness', checkPageSourceCompleteness],
    ['checkPageRequiresKind', checkPageRequiresKind],
    ['checkPagePrintComposition', checkPagePrintComposition],
    ['checkPageDefaultPlacement', checkPageDefaultPlacement],
    ['checkPageRegionPlacement', checkPageRegionPlacement],
    ['checkPageRecordBindingPlacement', checkPageRecordBindingPlacement],
    ['checkPageMainRegionWidth', checkPageMainRegionWidth],
    ['checkPageRecordPlacesComponent', checkPageRecordPlacesComponent],
    ['checkGlobalFilterDateDefaultValue', checkGlobalFilterDateDefaultValue],
  ] as const)('%s — reference identity, and the `(value, ctx)` arity', (name, fn) => {
    expect((ui as Record<string, unknown>)[name]).toBe(fn);
    expect(typeof fn).toBe('function');
    expect(fn.length).toBe(2);
  });

  // [#17063] The retired member, from the same surface, in the same leg. A
  // downstream mirror re-attaching a check it imports from here is the whole
  // point of this file, so the barrel is where a relapse would first become
  // reachable — the runtime namespace answers it, with the survivors
  // above as the lit control that the namespace is really populated.
  it('no longer exports `checkListViewPageMount` — retired with the mount it policed', () => {
    expect('checkListViewPageMount' in (ui as Record<string, unknown>)).toBe(false);
  });

  it('no longer exports `checkPageComponentViewData` — the props rule judges the component bag', () => {
    expect('checkPageComponentViewData' in (ui as Record<string, unknown>)).toBe(false);
  });

  it('no longer exports `checkPageSlotPair` — retired with the `tabs` slot', () => {
    expect('checkPageSlotPair' in (ui as Record<string, unknown>)).toBe(false);
  });
});
