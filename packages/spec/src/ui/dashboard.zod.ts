// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { ProtectionSchema } from '../shared/protection.zod';
import { MetadataProtectionFields } from '../kernel/metadata-protection.zod';
import { OverrideDeclarationFields } from '../kernel/override-declaration.zod';
import { strictObject } from '../shared/strict-object';
import type { KeySetGuidance } from '../shared/suggestions.zod';
import { FilterConditionSchema } from '../data/filter.zod';
import { analyticsCarrierFilter } from './analytics-carrier-filter';
import { DateGranularity } from '../data/query.zod';
import { DATE_MACRO_WRAPPED_RE, isDateMacroToken } from '../data/date-macros.zod';
import { DATE_RANGE_PRESETS } from '../data/date-range-presets';
import { DASHBOARD_DATE_RANGE_DEFAULT_RANGE } from './dashboard-date-range-default';
import { ChartTypeSchema, ChartConfigSchema, type ChartType } from './chart.zod';
import { ActionType } from './action.zod';
import { navigationTargetRefusal } from './navigation-target';
import { duplicateGlobalFilterNames, reservedDateRangeGlobalFilters } from './duplicate-global-filter-names';
import { DASHBOARD_WIDGET_DUPLICATE_ID_RULE_ID, duplicateWidgetIds } from './duplicate-widget-ids';
import { reportAtRestToleratedRule } from '../automation/at-rest-tolerance';
import { SnakeCaseIdentifierSchema } from '../shared/identifiers.zod';
// `AriaPropsSchema` is no longer imported here: `widgets[].aria` was retired
// (#5010). The shape itself is NOT removed — it stays live on `page.aria` /
// `page.components[].aria` and on the list view's `aria`, whose renderers
// really do apply it. (NOT on `app.aria`: that key is a `retiredKey()`
// tombstone of its own, removed in the same 17.0.0 — #6756.) See the
// tombstone below.
import { I18nLabelSchema } from './i18n.zod';
import { EmptyStateSchema } from './view.zod';
// `ResponsiveConfigSchema` is no longer imported here: `widgets[].responsive`
// was retired (#4876). At the time the shape survived on
// `page.components[].responsive`; #11027 then measured THAT carrier dead too
// (zero callers of either objectui implementation) and retired the key and the
// shape whole. See the tombstone below.

/**
 * Color variant for dashboard widgets (e.g., KPI cards).
 */
import { lazySchema } from '../shared/lazy-schema';
import { retiredKey } from '../shared/retired-key';
// [#22611] The audience gate's ONE describe, shared with `ListViewSchema` and
// declared outside the `ui` barrel.
import { AUDIENCE_REQUIRED_PERMISSIONS_DESCRIPTION } from './audience-required-permissions';
export const WidgetColorVariantSchema = lazySchema(() => z.enum([
  'default',
  'blue',
  'teal',
  'orange',
  'purple',
  'success',
  'warning',
  'danger',
]).describe('Widget color variant'));

/**
 * Action type for DASHBOARD HEADER action buttons.
 *
 * Named `Widget…` for history only — since #5010 its single consumer is
 * `DashboardHeaderActionSchema`. The per-widget `actionType` this was also
 * shared with was retired in 17.0.0: no renderer ever drew a per-widget button.
 *
 * `ActionType` itself, not a hand-kept subset of it. The two lists had drifted
 * apart by one member — `form` — and the disagreement was backwards: a
 * dashboard header action button dispatches through the same `ActionRunner`
 * that implements `form` (objectui's `DashboardRenderer` routes everything
 * except a raw `url` into it, deliberately, so a `flow` header action works —
 * objectstack#3528). So the narrower enum rejected at validation exactly what
 * the shared dispatcher then executes at runtime.
 *
 * Derived rather than restated: a type added to `ActionType` is dispatchable
 * from a header action the moment the runner implements it, with no second list
 * to remember.
 */
export const WidgetActionTypeSchema = lazySchema(() => ActionType.describe('Widget action type'));

/**
 * Shared history for this file (#4001).
 *
 * `DashboardWidgetSchema` has been strict since the ADR-0021 cutover, and its
 * error map says why in its own words: undeclared keys "were dropped silently
 * before strict validation, shipping inert metadata". Everything AROUND the
 * widget — the header, the filter bar, the dashboard itself — kept the posture
 * the widget was rescued from.
 */
const DASHBOARD_HISTORY =
  'Until this shape was closed these were dropped silently — the dashboard still rendered, '
  + 'without whatever the key was meant to configure.';

/**
 * The scheme set of a url header action's `actionUrl` — the grammar is
 * `navigation-target.ts`'s, the one the console's action runner applies at the
 * click (ruling A+ on objectstack-ai/objectui#12191); this only scopes it to
 * the url route. ⛔ No second URL grammar here.
 *
 * The url route is `actionType: 'url'` OR an omitted `actionType`. The contract
 * states no default for the key, and its two readers that assign one both
 * assign `'url'`: objectui's `DashboardRenderer` builds the header action's
 * `ActionDef` with `type: actionType || 'url'`, and `@objectstack/lint`'s
 * `validateDashboardActionRefs` applies the same default. So an omitted type is
 * judged, not waved through: a refused target never works on either reading.
 * On every other type `actionUrl` names a script, flow, page, endpoint or form
 * and is untouched. The refusal names both spellings of the url route, so an
 * author who meant a flow or a script learns that declaring `actionType` is the
 * way out.
 */
const HEADER_ACTION_URL_SUBJECT =
  "A dashboard header action's `actionUrl`, a url target when `actionType` is `'url'` or omitted,";

function refuseUnopenableHeaderActionUrl(
  data: { actionUrl: string; actionType?: string },
  ctx: z.core.$RefinementCtx,
): void {
  if (data.actionType !== undefined && data.actionType !== 'url') return;
  const refusal = navigationTargetRefusal(data.actionUrl, HEADER_ACTION_URL_SUBJECT);
  if (refusal !== undefined) ctx.addIssue({ code: 'custom', path: ['actionUrl'], message: refusal });
}

/**
 * Dashboard Header Action Schema
 * An action button displayed in the dashboard header area.
 *
 * Each field carries a JSON Schema `title` (#16458): the ITEM-level authoring
 * name. A repeater row is not a form field — the Studio property panel renders
 * `header.actions[]` as a table whose column headers read
 * `items.properties[k].title ?? k` from the JSON Schema derived by
 * `z.toJSONSchema(DashboardSchema)`, never from a `FormFieldSpec` label. With
 * no `title`, the fallback arm runs for every locale, English included, and the
 * machine key is what the maker sees. The title is the English name; a locale
 * bundle names the same column through
 * `metadataForms.dashboard.fields['header.actions.<field>'].label`, which
 * `resolveMetadataFormSchemaTitles` (`system/i18n-resolver.ts`) overlays onto
 * the derived schema. `dashboard.metadata-form.ts` declares the same four children with
 * the same labels so the extractor emits those keys; `dashboard.test.ts` pins
 * the two spellings equal.
 */
export const DashboardHeaderActionSchema = lazySchema(() => strictObject({
  surface: 'this dashboard header action',
  history: DASHBOARD_HISTORY,
  aliases: { title: 'label', text: 'label', name: 'label', url: 'actionUrl', href: 'actionUrl', link: 'actionUrl', target: 'actionUrl', type: 'actionType', kind: 'actionType' },
}, {
  /** Action label */
  label: I18nLabelSchema.describe('Action button label').meta({ title: 'Label' }),

  /**
   * Action URL or target.
   *
   * **The url scheme set** (`actionType: 'url'`, or `actionType` omitted):
   * `actionUrl` is an `http://` or `https://` URL, a `mailto:` address, an
   * in-app path that starts with `/` or `./`, or a template that opens with
   * `${` (judged after interpolation, at the click). Every other scheme, a
   * protocol-relative `//host`, a `/` followed by a backslash, a tab / line
   * feed / carriage return anywhere, and a bare relative target are refused at
   * parse — the same set the console's action runner opens
   * (`navigation-target.ts`). On every other `actionType` it names the script,
   * flow, page, endpoint or form, and is untouched.
   */
  actionUrl: z.string().describe("URL or target for the action. When actionType is 'url' or omitted: an http:// or https:// URL, a mailto: address, or an in-app path starting with / or ./ — every other scheme and a protocol-relative //host are refused.").meta({ title: 'Action URL' }),

  /** Action type */
  actionType: WidgetActionTypeSchema.optional().describe('Type of action').meta({ title: 'Action Type' }),

  /** Icon identifier */
  icon: z.string().optional().describe('Icon identifier for the action button').meta({ title: 'Icon' }),
}).superRefine(refuseUnopenableHeaderActionUrl).describe('Dashboard header action'));

/**
 * Dashboard Header Schema
 * Structured header configuration for the dashboard.
 */
export const DashboardHeaderSchema = lazySchema(() => strictObject({
  surface: 'this dashboard header',
  history: DASHBOARD_HISTORY,
  aliases: { title: 'showTitle', description: 'showDescription', buttons: 'actions', links: 'actions' },
  guidance: {
    // The header shows the DASHBOARD's own label/description — it does not
    // carry copy of its own, which is the mistake `title:`/`subtitle:` here is.
    subtitle: 'the header renders the dashboard\'s own `label`/`description` — there is no separate header copy; toggle them with `showTitle`/`showDescription`',
  },
}, {
  /** Whether to show the dashboard title in the header */
  showTitle: z.boolean().default(true).describe('Show dashboard title in header'),

  /** Whether to show the dashboard description in the header */
  showDescription: z.boolean().default(true).describe('Show dashboard description in header'),

  /** Action buttons displayed in the header */
  actions: z.array(DashboardHeaderActionSchema).optional().describe('Header action buttons'),
}).describe('Dashboard header configuration'));

/**
 * The three key FAMILIES the widget shape rejects with a prescription rather
 * than a rename — declared as `strictObject` `guidanceSets` (#6619), which is
 * the form the shared template grew so these could stop being a hand-written
 * `$ZodErrorMap`.
 *
 * Set-keyed, not exact-keyed, and that is the whole reason the form had to
 * exist: eleven legacy analytics keys share ONE migration answer, and
 * transcribing it eleven times into `guidance` would have emitted the paragraph
 * once per key written. A set answers once per message however many of its
 * members appear.
 *
 * - **Pre-ADR-0021 inline analytics** (`object`/`categoryField`/`valueField`/
 *   `aggregate`/`rowField`/`columnField`/…): removed from the authorable spec at
 *   `@objectstack/spec` 9.0.0 (the single-form cutover). Bind a `dataset` and
 *   select `dimensions`/`values` instead.
 * - **objectui-internal props** (`component`, inline `data`): renderer-only
 *   capabilities that are intentionally not modeled server-side (framework#3251
 *   decision tree) — they must not appear on AI-authored dashboard metadata.
 * - **The #5022 drill near-key**, in all three spellings an author reaches for.
 *   A dashboard widget has NO per-widget drill configuration, by design: an
 *   ADR-0021 dataset-bound widget drills through the semantic layer, deriving
 *   the target object and filter from the clicked dataset row. Saying only
 *   "unrecognized key" here would leave the author to conclude the capability
 *   is missing, when in fact it is automatic — and would leave them guessing
 *   between two real keys on two other surfaces.
 *
 * ⚠️ The three used to be an if/else chain, so exactly ONE fired even when a
 * widget carried keys from two families and the other prescription was silently
 * dropped. Declared as sets they all fire, one bullet each, in declaration
 * order — the one deliberate behaviour change in this fold (#6619).
 */
const WIDGET_GUIDANCE_SETS = [
  {
    name: 'LEGACY_WIDGET_ANALYTICS_KEYS',
    keys: [
      'object', 'categoryField', 'categoryGranularity', 'valueField', 'aggregate',
      'aggregation', 'rowField', 'columnField', 'xAxisField', 'yAxisFields', 'measures',
    ],
    prescription:
      'The pre-ADR-0021 inline analytics shape (`object` + `categoryField` + '
      + '`valueField` + `aggregate`, pivot `rowField`/`columnField`) was removed — '
      + 'bind a `dataset` and select `dimensions` + `values` by name. Renderer-only '
      + 'settings belong under `options`.',
  },
  {
    name: 'QUARANTINED_WIDGET_KEYS',
    keys: ['component', 'data'],
    prescription:
      '`component` and inline `data` are objectui-internal renderer capabilities, '
      + 'not part of the author-facing dashboard spec.',
  },
  {
    name: 'WIDGET_DRILL_NEAR_KEYS',
    keys: ['drillDown', 'drilldown', 'drill'],
    prescription:
      'Drill-through on a dashboard is AUTOMATIC and not configurable per widget: '
      + 'a dataset-bound widget derives the drill target and filter from the dataset row '
      + 'that was clicked, and a `table`/`pivot` widget is the one to reach for when you '
      + 'want the detail to be clickable (`metric`/`chart` render the aggregate only). '
      + 'The two configurable drills live elsewhere and neither is a widget key: '
      + '`drillDown` (camelCase, a config object) is the react-tier `<ObjectChart drillDown={…}>` '
      + 'prop — `ChartDrillDownSchema`; `drilldown` (all lowercase, a boolean) is '
      + '`ReportSchema.drilldown` (ADR-0021 D2, on by default).',
  },
] as const satisfies readonly KeySetGuidance[];

/**
 * The widget's own history sentence — the explanatory clause emitted LAST,
 * after both fix channels (#5955 / #6416). Distinct from `DASHBOARD_HISTORY`:
 * the widget has been strict since the ADR-0021 cutover, so it says what
 * happened before THAT, in its own words.
 */
const WIDGET_HISTORY =
  'Undeclared top-level keys were dropped silently before strict validation, '
  + 'shipping inert metadata; a stale or mis-layered key is now a loud parse error.';

/**
 * Widget `options` — an open bag, with the keys that reach the ANALYTICS QUERY
 * declared explicitly (framework#3588).
 *
 * The bag stays open (`passthrough`), but an undeclared key in it is NOT a
 * renderer setting. `dataset` is required, so every widget renders through
 * objectui's dataset-bound path (`DatasetWidget`), and that path is meant to
 * read exactly the five keys declared below. Any other key parses and reaches
 * no renderer. The #20960 census measured that on objectui `main` (read points
 * recorded in `liveness/dashboard.json`, row `widgets.options`) over every key
 * this repo's examples wrote here (`format`, `currency`,
 * `color`, `suffix`, `showLegend`, `horizontal`, `showDataLabels`): none is
 * read on that path — only the legacy inline arm, which a widget carrying a
 * `dataset` never reaches, spreads the bag into component props — so each was
 * removed from its producer rather than declared.
 *
 * `description` — the metric sub-caption — is RETIRED, not left undeclared:
 * no authored source ever wrote it, its only writer was `translateDashboard`'s
 * overlay of a `subCaption` bundle entry, and ruling C on objectui#11389
 * (reversing #5428 item 4) retired it at both ends, objectstack first
 * (#21257). The overlay is gone, `subCaption` is a tombstone on the widget
 * translation node (`system/translation.zod.ts`), and objectui#11389 drops the
 * renderer's read. A widget keeps ONE authored description,
 * `widget.description`, rendered as the card-header subtitle; a caption under a
 * metric's value, if a named user ever needs one, returns as a declared
 * widget-level key outside `options`, never as `options.description`.
 *
 * ⛔ A key is declared here only with both a writer and a read site on the
 * dataset-bound path, and it then joins `CONSUMED_WIDGET_OPTION_KEYS` in
 * `@objectstack/sdui-parser` (`check:widget-option-census`).
 *
 * Presentation has declared homes instead: a number's face is the dataset
 * MEASURE's `format` + `currency`, a tile's accent is the widget's
 * `colorVariant`, and a chart's look is the widget's `chartConfig`.
 *
 * What the declared keys below buy is a real contract for the four that are
 * NOT presentation-only: they change the SQL the dataset query compiles to, so
 * a wrong VALUE for one (`sortOrder: 'sideways'`) is an author-time type error
 * and a parse error. A misspelled KEY is neither: the bag is open, so
 * `sortDirection` or `granularity` compiles and parses like any other extra
 * and changes nothing. What names it is the `unconsumed-widget-option`
 * warning `os validate`, `os build` and `os lint` raise for a key the
 * dataset-bound path does not read — a warning, so none of the three fails on
 * it.
 *
 * The dashboard/report renderer lowers these into the `DatasetSelection` it
 * posts (`dateGranularity`, `order`, `limit`); see the field docs on
 * `DatasetSelection` in `contracts/analytics-service.ts` for their exact
 * runtime semantics and precedence.
 */
export const DashboardWidgetOptionsSchema = lazySchema(() => z.object({
  /**
   * Bucket this widget's selected DATE dimensions (e.g. group a daily
   * `close_date` into months for a trend line). Overrides the dataset
   * dimension's own `dateGranularity` default for this widget only.
   */
  dateGranularity: DateGranularity.optional()
    .describe('Bucket selected date dimensions (day/week/month/quarter/year)'),

  /**
   * Order rows by this dimension or measure name — must be one this widget
   * actually selects (a `dimensions` entry or a `values` entry).
   */
  sortBy: z.string().optional().describe('Dimension/measure name to order by'),

  /** Sort direction for `sortBy` (default ascending). */
  sortOrder: z.enum(['asc', 'desc']).optional().describe('Sort direction for sortBy'),

  /**
   * Max rows to render. Applied AFTER ordering, so a "top 10" needs `sortBy`
   * to be meaningful; without one the runtime orders by the selected
   * dimensions so the truncated window is at least deterministic.
   */
  limit: z.number().int().positive().optional().describe('Max rows (applied after ordering)'),

  /**
   * Explicit stage order for a `funnel` widget. Values are the dimension's
   * STORED values (e.g. `['qualification', 'needs_analysis', 'proposal',
   * 'negotiation']`), not display labels. Omit to let the renderer fall back
   * to the dimension field's own picklist option order, which is the pipeline
   * order an author already declared on the object.
   *
   * `funnel` is the ONLY widget `type` that reads this key, and since the
   * ADR-0049 gate the schema enforces that rather than documenting it: on
   * every other type — `bar` / `horizontal-bar` / `column`, `line`, `area`,
   * `pie`, `donut`, `treemap`, `sankey`, `radar`, `scatter`, `combo`, the
   * tabular and single-value families — the key is REFUSED at parse
   * ({@link checkDashboardWidgetStageOrder}), because it used to be accepted,
   * forwarded to the renderer, consulted by no branch, and the authored order
   * simply absent from what rendered. Order those types with `sortBy` /
   * `sortOrder`, which lower into the dataset query itself.
   *
   * There is no `pyramid` widget type. It was removed from `ChartTypeSchema`
   * as a variant that only ever rendered as `funnel` (see the taxonomy NOTE at
   * the foot of `chart.zod.ts`; `chart.test.ts` pins the refusal alongside its
   * fallback-only siblings). Write `type: 'funnel'`.
   */
  stageOrder: z.array(z.union([z.string(), z.number(), z.boolean()])).optional()
    .describe(
      'Explicit stage order for a funnel widget, as the dimension\'s stored values. '
      + '`funnel` is the only widget type that reads it, and the schema refuses it on '
      + 'any other type rather than accepting an order nothing consults — order those '
      + 'with sortBy/sortOrder instead. '
      + 'There is no `pyramid` widget type — write `funnel`.',
    ),
}).passthrough().describe('Widget configuration — declared query keys + open renderer extras'));

// ── `compareTo` convergence prescriptions (#5011) ────────────────────────────
//
// Declared with `//` rather than `/** */` on purpose (the `CRYPTO_HASH_RETIRED`
// house style in `data/hook-body.zod.ts`): build-docs lifts JSDoc onto the
// reference page, and a retirement prescription is an upgrade note, not a doc
// for a shape that still exists.
//
// `{ offset }` promised a shift by an explicit duration. Nothing on the ADR-0021
// dataset path could run it: the executor's comparison contract is
// `{ kind, dimension? }` and there is no `offset` concept anywhere in it, so a
// forwarded `{ offset }` reached `dataset-executor.ts` with `dimension:
// undefined` and threw. It ran only on the legacy inline chart path. Rather than
// implement calendar-offset arithmetic (whose month-length and leap-year corner
// cases are a silent-wrong-window bug farm) the arm retires: `'1y'` already has
// an exact equivalent, and the rest are expressible as a kind plus the window
// the widget's own `filter` resolves to.
const COMPARE_TO_OFFSET_RETIRED =
  '`dashboard.widgets[].compareTo.offset` was removed in @objectstack/spec 17.0.0 ('
  + 'ADR-0049 enforce-or-remove) — the analytics executor never had an `offset` concept, so on the '
  + 'ADR-0021 dataset path this arm did not shift a window, it threw '
  + '(`compareTo requires a timeDimension "undefined"`) and took the whole widget down with it. '
  + "Write the kind instead: `compareTo: { kind: 'previousPeriod' }` for the window just "
  + "before this one, `compareTo: { kind: 'previousYear' }` for the same window a calendar year "
  + "back — `{ offset: '1y' }` is exactly `previousYear`. For any other duration "
  + "(`'7d'`, `'1M'`, …) there is no faithful one-key rewrite: state the window you want on the "
  + "widget's own `filter` and compare it with `previousPeriod`, which steps whole calendar months "
  + '(a month, a quarter, a year) back by that many months, and any other window back by its number of days. '
  + 'The `1y` case left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool '
  + 'on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade; the other durations you re-state yourself.';

// The two string arms. They parsed, and on a dataset widget they then did
// NOTHING — DatasetWidget dropped them deliberately, because forwarding one made
// the executor throw. The value survives the rewrite verbatim; only its
// container changes, which is what makes this a mechanical conversion.
const COMPARE_TO_STRING_RETIRED = (kind: 'previousPeriod' | 'previousYear') =>
  `\`dashboard.widgets[].compareTo: '${kind}'\` (the bare string form) was removed in `
  + '@objectstack/spec 17.0.0 — the ADR-0021 dataset renderer silently DROPPED it, so the '
  + 'widget rendered its base numbers with the comparison the author asked for quietly absent. '
  + `Write \`compareTo: { kind: '${kind}' }\` instead — same comparison, spelled the way the `
  + 'analytics executor actually reads it (`DatasetSelection.compareTo`). Add `dimension` only '
  + 'when the selection has more than one dated time dimension; with one, the executor resolves '
  + 'it. '
  + 'This edit left `os migrate meta` with the protocol-16.x conversions: apply it by hand, or run the tool on a release that still carries the conversion — https://objectstack.ai/docs/protocol-upgrade.';

/**
 * The one widget `type` that reads `options.stageOrder`.
 *
 * Not a list, and it is the point of {@link checkDashboardWidgetStageOrder}
 * that it is not: the renderer consults the forwarded order inside a single
 * `chartType === 'funnel'` guard, so every other member of `ChartTypeSchema`
 * accepts the key and never looks at it.
 */
const STAGE_ORDER_HONOURING_TYPE = 'funnel';

/**
 * What `DashboardWidgetSchema.type` resolves to when a widget declares none —
 * held beside the check that has to talk about it, so the two cannot drift.
 */
const WIDGET_TYPE_DEFAULT = 'metric';

/**
 * ADR-0049 enforce-or-remove on `dashboard.widgets[].options.stageOrder` — the
 * key is gated to the one widget `type` whose renderer branch reads it.
 *
 * ## Why this is an OBJECT-level check and cannot be a field-level one
 *
 * `stageOrder` is declared inside {@link DashboardWidgetOptionsSchema}, and the
 * `type` that decides whether it means anything is that object's SIBLING one
 * level up on {@link DashboardWidgetSchema}. A refinement attached to
 * `stageOrder` sees the array and nothing else, so the rule has to run where
 * both keys are in scope. This file already has exactly that idiom — a named,
 * exported `(value, ctx)` check chained on with `.superRefine(…)`, the way
 * {@link checkGlobalFilterDateDefaultValue} is attached to
 * {@link GlobalFilterSchema} — and this follows it rather than inventing a
 * second shape.
 *
 * ⚠️ What the export BUYS, stated precisely, because the looser version of this
 * sentence is false. Attaching by identifier does NOT make the rule survive a
 * `.shape` mirror — it only makes re-attachment POSSIBLE. Probed on this
 * schema: `z.strictObject(DashboardWidgetSchema.shape)` ACCEPTS a
 * `horizontal-bar` widget carrying `stageOrder` and reports zero object-level
 * checks, while `.extend({})` keeps the refusal; a lit control (`type:
 * 'ziggurat'`) is refused by BOTH, so the mirror does carry the fields and it
 * is precisely the object-level check that is dropped. A mirror gets this rule
 * only by importing the export and chaining it — see non-coverage 4 below.
 *
 * ## What was wrong
 *
 * `options` is an open bag and `stageOrder` was an ungated member of it, so a
 * `horizontal-bar` (or `line`, or `pie`, or `table`) widget carrying an
 * authored lifecycle order parsed, booted, forwarded the array to the renderer
 * — and rendered in whatever order the analytics query happened to return.
 * Nothing warned and nothing refused; the authored order was simply not there.
 * That is the silent shape ADR-0049 exists to end, and a doc sentence saying so
 * is not enforcement: the only thing standing between an author and a key that
 * does nothing was prose they had to read first.
 *
 * ## What the refusal says, and why it says that much
 *
 * A bare "unrecognized key" would be a poor repair for a defect whose whole
 * content was silence, so the message names all three things the author needs:
 * the key, the widget `type` this widget carries, and the one `type` that
 * honours it — plus the keys that DO order every other type (`sortBy` /
 * `sortOrder`, which lower into the dataset query itself rather than being
 * re-sorted after the fact).
 *
 * ## What this check deliberately does NOT reach
 *
 * Five shapes, named so the gate is not read as complete:
 *
 *  1. **A widget that declares no `type`.** `type` carries
 *     `.default(WIDGET_TYPE_DEFAULT)` and zod applies defaults BEFORE
 *     object-level checks, so an omitted `type` arrives here as `metric` and
 *     is indistinguishable from one an author wrote. The verdict is right
 *     either way — `metric` does not read the key — but the message cannot
 *     claim the author wrote it, so that one case carries an extra sentence
 *     instead.
 *  2. **A widget whose `type` is not a declared member at all.** Measured:
 *     zod treats `ChartTypeSchema`'s `invalid_value` as aborting and skips
 *     every object-level check for that input, so `type: 'ziggurat'` plus a
 *     `stageOrder` reports the type refusal alone. That is the useful order —
 *     fix the type, re-parse, then learn about the key — but it does mean the
 *     two refusals are never seen together.
 *  3. **The array's CONTENTS.** Still unconstrained `string | number |
 *     boolean` members, unmatched against the dimension's picklist values. A
 *     `funnel` carrying a misspelled stage still parses and still renders that
 *     stage in the sentinel position; whether a stored value exists is a fact
 *     about the dataset, not about the widget, and is not reachable from this
 *     schema.
 *  4. **objectui's CLIENT-SIDE authoring door, which is a `.shape` mirror and
 *     therefore runs no object-level check of this schema's at all.**
 *     `@object-ui/types` builds its own `DashboardWidgetSchema` from
 *     `specFieldsExcept(SpecDashboardWidgetSchema.shape, …).extend({…}).strict()`,
 *     and that package re-attaches NONE of this spec's exported checks — 0
 *     occurrences of any of the five names in `packages/types/src`, against a
 *     lit control of 17 `specFieldsExcept` call sites and the mirror line
 *     itself present (recorded in `packages/spec/liveness/dashboard.json`, row
 *     `widgets`). So until objectui imports and chains
 *     {@link checkDashboardWidgetStageOrder}, its door keeps accepting
 *     `stageOrder` on a `bar`: this refusal is the PUBLISH door's, not the
 *     editor's. ⚠️ Note what that mirror does to `type` — it drops the key
 *     from the spread and redeclares it `DashboardWidgetTypeSchema.optional()`
 *     with NO default, so a typeless widget reaches a re-attached check as
 *     `undefined` rather than as `metric`. This function defaults it itself
 *     for exactly that caller, so re-attaching IS sufficient; the message's
 *     "resolves to `metric`" sentence is this schema's vocabulary, and a
 *     mirror that wants its own wording writes its own.
 *  5. **Consumers that DERIVE from this schema with `.omit()` / `.pick()` /
 *     `.partial()`.** zod 4 throws on all three once an object carries a
 *     refinement (`.omit() cannot be used on object schemas containing
 *     refinements`), so this change converts those three from working to
 *     throwing. Latent rather than live: no consumer in either repo derives
 *     the widget schema that way today. `.extend()` is unaffected and keeps
 *     the refusal, which is the spelling the mirrors actually use.
 */
export function checkDashboardWidgetStageOrder(
  widget: { type?: unknown; options?: { stageOrder?: unknown } | null },
  ctx: z.RefinementCtx,
): void {
  const stageOrder = widget.options?.stageOrder;
  if (stageOrder === undefined) return;

  // `?? WIDGET_TYPE_DEFAULT` is UNREACHABLE through this schema's own door —
  // zod applies `type`'s default before object-level checks, so `widget.type`
  // is always a string by the time this runs, and the accept set is unmoved.
  // It is here for the OTHER caller this function has: a mirror that imports
  // the export and chains it onto a shape whose `type` carries no default (see
  // non-coverage 4). Without it the export would refuse strictly less than the
  // door it is exported FROM, which is the one thing an exported check may not
  // do — `object-refinement-check-exports.test.ts` compares the two on the RAW
  // fixture and pins the equivalence.
  const type = widget.type ?? WIDGET_TYPE_DEFAULT;
  if (type === STAGE_ORDER_HONOURING_TYPE) return;
  // A `type` that is not a declared member never reaches here — measured: zod
  // treats `ChartTypeSchema`'s `invalid_value` as aborting, so the object-level
  // checks are skipped for that input and the author reads ONE refusal, about
  // the key they must fix. This guard covers the remaining non-string shapes
  // and keeps the interpolation below honest rather than printing `[object
  // Object]` at an author.
  if (typeof type !== 'string') return;

  // `type` carries `.default('metric')` and zod applies defaults before
  // object-level checks, so a widget that declared NO type arrives here as
  // `metric` and cannot be told apart from one that wrote `metric`. The
  // refusal is right either way — `metric` does not read the key — and the
  // extra sentence is added only in that one ambiguous case rather than on
  // every message.
  const defaultedTypeNote = type === WIDGET_TYPE_DEFAULT
    ? ' (`' + WIDGET_TYPE_DEFAULT + '` is also what a widget that declares no `type` at all '
      + 'resolves to — if you meant a funnel, the `type` key is missing rather than wrong.)'
    : '';

  ctx.addIssue({
    code: 'custom',
    path: ['options', 'stageOrder'],
    message:
      '`options.stageOrder` is authored on a widget of `type: '
      + `'${type}'`
      + "`, and `type: '" + STAGE_ORDER_HONOURING_TYPE + "'` is the only widget type that "
      + 'reads it — on every other type the key parses, is forwarded to the renderer, and no '
      + 'branch consults it, so the order you wrote is silently absent from what renders. '
      + "Either write `type: '" + STAGE_ORDER_HONOURING_TYPE + "'`, or delete `stageOrder` "
      + 'and order this widget with `options.sortBy` + `options.sortOrder`, which lower into '
      + 'the dataset query itself instead of re-sorting what it returned.'
      + defaultedTypeNote,
  });
}

/**
 * The widget `type`s that render exactly ONE number — the metric FAMILY.
 *
 * Read off `ChartTypeSchema`'s own "Performance (single value)" group, which
 * is the taxonomy's word for the same set: `metric`/`kpi` render a number and
 * `gauge`/`solid-gauge`/`bullet` "render a value today and gain a dial when a
 * gauge renderer lands". A dial is still one value; nothing in the group has a
 * second mark to put a second measure on.
 *
 * Declared here beside the check rather than exported from `chart.zod.ts`: the
 * taxonomy groups by RENDERER FAMILY in a comment, and a comment is not a set.
 * Widening it later (a real gauge that draws a target band, say) is a one-line
 * edit here plus a relaxation of this rule — the direction that costs an author
 * nothing.
 */
const SINGLE_MEASURE_WIDGET_TYPES = ['metric', 'kpi', 'gauge', 'solid-gauge', 'bullet'] as const;

/**
 * objectui#8894 ruling D — a metric-family widget declares EXACTLY ONE measure.
 *
 * ## What was wrong
 *
 * `values` is `z.array(z.string()).min(1)` with no upper bound, so a `metric`
 * tile could declare three measures. All three were selected, the analytics
 * query ran all three, and the tile rendered `values[0]`: the other two were
 * queried and thrown away. That is the declared≠delivered shape ADR-0049 exists
 * to end, and it had been kept alive by a runtime warning — objectui#8887
 * landed a sub-caption saying the extra measures are not rendered, which makes
 * the tile HONEST about dropping them without making the document legal.
 *
 * The maintainer's standing ruling on this class is 「协议不正确的应该先修改协议。」
 * and objectui#8894 decision batch #119 item 4 (2026-09-12) took option **D**
 * on this instance: judge the protocol wrong. A single-value card is one
 * measure on every mainstream dashboard product; several numbers is a different
 * visual, not a variant of this one.
 *
 * ## Why an object-level check and not a per-`type` union arm — MEASURED
 *
 * The card left the spelling to this seat. Both spellings refuse the same
 * document; they differ in what the author is told about EVERY OTHER mistake.
 * Measured on this tree, eight widget bodies through
 * `z.union([metricArm, otherArm])` (arms built with `.safeExtend()`, since zod
 * 4.4.3 throws `Cannot overwrite keys on object schemas containing refinements`
 * on a plain `.extend()` that redeclares a key) versus one more `.superRefine`
 * on this strict object:
 *
 * | body | union arms | this spelling |
 * |---|---|---|
 * | `bogusProp` on a widget | `(root) invalid_union: Invalid input` | the strict-object refusal, naming the key + the history sentence |
 * | `categoryField`/`valueField` | `(root) invalid_union: Invalid input` | the {@link WIDGET_GUIDANCE_SETS} ADR-0021 prescription |
 * | `titel` | `(root) invalid_union: Invalid input` | `Did you mean \`titel\` → \`title\`?` |
 * | `type: 'ziggurat'` | `(root) invalid_union: Invalid input` | `invalid_value` at `type`, listing all twenty |
 *
 * Four of eight bodies lose their whole diagnostic to one bare `Invalid input`.
 * That is not a new observation on this file — the `compareTo` docblock above
 * records the same measurement for the same reason (#5014: "a union collapses
 * into one bare `Invalid input` on the wire … A plain strict object's errors
 * reach the author"), and `view-union-diagnostics.test.ts` is the whole
 * apparatus objectui needed because `ViewMetadataSchema` IS a union. Adding a
 * second union to this file would be commissioning that apparatus again to buy
 * a refusal the object-level form gives for free.
 *
 * So: one more check on the same door, attached by identifier, exactly as
 * {@link checkDashboardWidgetStageOrder} is.
 *
 * ## What the refusal says
 *
 * It names the widget (its `id` and its `type`), states the rule in the ruling's
 * own words — one measure per tile, make N tiles for N measures — and names the
 * shapes that DO render several numbers, so "I really do want three" has an
 * answer that is not "delete two".
 *
 * ## What this check deliberately does NOT reach
 *
 * Five shapes, named so the gate is not read as complete:
 *
 *  1. **The EMPTY array.** `values: []` is refused by the field's own `.min(1)`
 *     with `too_small`, and this check returns on it rather than adding a
 *     second issue about a tile with no measure at all. "Exactly one" is the
 *     CONJUNCTION of that `.min(1)` and this upper bound, not this check alone
 *     — a mirror that re-attaches this export onto a shape whose `values`
 *     carries no `.min(1)` gets the upper bound only.
 *  2. **A widget that declares no `type`.** `type` carries
 *     `.default(WIDGET_TYPE_DEFAULT)`, which is `metric` — a member of this
 *     family — and zod applies defaults BEFORE object-level checks, so an
 *     omitted `type` arrives here as `metric` and is refused like an authored
 *     one. The verdict is right either way; the message carries an extra
 *     sentence in that ambiguous case rather than claiming the author wrote it.
 *  3. **A `type` outside `ChartTypeSchema`.** zod treats that `invalid_value`
 *     as aborting and skips every object-level check for the input, so
 *     `type: 'ziggurat'` plus four measures reports the type refusal alone.
 *  4. **Whether the measures EXIST in the bound dataset.** Still a fact about
 *     the dataset, not about the widget, and unreachable from this schema — a
 *     tile naming one measure nobody declared parses exactly as before.
 *  5. **objectui's CLIENT-SIDE authoring door**, a `.shape` mirror that runs no
 *     object-level check of this schema's (read point recorded in
 *     `liveness/dashboard.json`, row `widgets`):
 *     `@object-ui/types` builds its own `DashboardWidgetSchema` from
 *     `specFieldsExcept(SpecDashboardWidgetSchema.shape, …).extend({…}).strict()`
 *     and re-attaches none of this file's exported checks. Until it imports and
 *     chains this one, the dashboard EDITOR keeps accepting three measures on a
 *     `metric` and the author meets the refusal at PUBLISH. That mirror also
 *     redeclares `type` with no default, so a typeless widget reaches a
 *     re-attached check as `undefined`; this function defaults it itself for
 *     exactly that caller.
 */
export function checkDashboardWidgetMetricMeasureArity(
  widget: { id?: unknown; type?: unknown; values?: unknown },
  ctx: z.RefinementCtx,
): void {
  const values = widget.values;
  // Not an array, or empty, or already the one measure the family takes: the
  // field's own `z.array(z.string()).min(1)` owns both of the first two
  // verdicts and says them better (`too_small` at `values`), and the third is
  // the legal document. See non-coverage 1.
  if (!Array.isArray(values) || values.length <= 1) return;

  // `?? WIDGET_TYPE_DEFAULT` is UNREACHABLE through this schema's own door —
  // zod applies `type`'s default before object-level checks. It is here for the
  // mirror that re-attaches this export onto a shape whose `type` carries no
  // default (non-coverage 5), so the export never refuses LESS than the door it
  // is exported from; `object-refinement-check-exports.test.ts` pins that
  // equivalence on the raw fixture.
  const type = widget.type ?? WIDGET_TYPE_DEFAULT;
  if (typeof type !== 'string') return;
  if (!(SINGLE_MEASURE_WIDGET_TYPES as readonly string[]).includes(type)) return;

  // Same ambiguity the stage-order check carries, and the same repair: a widget
  // that declared NO type arrives here as `metric` and cannot be told apart
  // from one that wrote it, so the extra sentence is added only in that case.
  const defaultedTypeNote = type === WIDGET_TYPE_DEFAULT
    ? ' (`' + WIDGET_TYPE_DEFAULT + '` is also what a widget that declares no `type` at all '
      + 'resolves to — if you meant a chart, the `type` key is missing rather than wrong.)'
    : '';
  const widgetName = typeof widget.id === 'string' && widget.id.length > 0
    ? '`' + widget.id + '`'
    : 'this widget';

  ctx.addIssue({
    code: 'custom',
    path: ['values'],
    message:
      'Widget ' + widgetName + ' declares ' + values.length + ' measures on `type: '
      + `'${type}'`
      + '`, and a metric-family widget ('
      + SINGLE_MEASURE_WIDGET_TYPES.map((t) => '`' + t + '`').join(' / ')
      + ') renders exactly ONE number: one measure per tile, so make N tiles for N '
      + 'measures. Every measure after `values[0]` was queried and then dropped on the '
      + 'floor by the renderer — keep the one this tile is for, and give each of the '
      + 'others its own widget with its own `id` (and `layout`, if you pin positions). '
      + 'If you meant several numbers in ONE widget, that is a different visual: '
      + "`type: 'table'` renders a row of measures, and the chart families "
      + "(`bar` / `line` / `area` / `combo`) render one mark per measure."
      + defaultedTypeNote,
  });
}

/**
 * The widget `type`s that DECLARE a rendering for several measures on a widget
 * with NO dimension — the multi-measure set. One exported constant, and the only
 * list of it anywhere: {@link checkDashboardWidgetChartMeasureArity}
 * reads it, that check's refusal text reads it, the `values` doc string reads it,
 * and objectui's `.shape` mirror is to import it rather than restate it.
 *
 * What each member renders when `dimensions` is empty or absent:
 *
 * | type | the several measures become |
 * |---|---|
 * | `table` | one row, one column per measure |
 * | `pivot` | one row of measure columns |
 * | `bar` / `column` / `horizontal-bar` | one bar per measure — the bar family's orientations |
 * | `line` / `area` | one series per measure |
 * | `combo` | one series per measure, mixed marks on shared axes |
 *
 * Every other member of `ChartTypeSchema` is outside the set, and a dimensionless
 * widget of one of them carrying two or more measures is refused — by exactly
 * one of two checks: the metric FAMILY (`SINGLE_MEASURE_WIDGET_TYPES` above) by
 * {@link checkDashboardWidgetMetricMeasureArity}, which refuses a second measure
 * at ANY dimensionality, and the remaining seven — `pie`, `donut`, `funnel`,
 * `scatter`, `radar`, `treemap`, `sankey`, named here as a reading, never as a
 * list any code consults — by the chart check's dimensionless arm. Those seven,
 * with nothing to split by, drew `values[0]` and dropped the rest. Five of them
 * also draw one series WITH a dimension, and that check refuses those at any
 * dimensionality ({@link SINGLE_SERIES_CHART_TYPES}).
 *
 * Widening is free and is the direction this constant moves: a type that gains a
 * DECLARED multi-measure rendering (a radar of measures, a funnel of measure
 * stages) joins here with no migration, because a narrowing that is later
 * relaxed costs an author nothing. ⛔ Never add a member to make a document
 * parse — only when a renderer draws every measure.
 *
 * `satisfies readonly ChartType[]`, so a member that is not a declared widget
 * type is a compile error rather than a silent no-op entry.
 */
export const DASHBOARD_WIDGET_MULTI_MEASURE_TYPES = [
  'table',
  'pivot',
  'bar',
  'column',
  'horizontal-bar',
  'line',
  'area',
  'combo',
] as const satisfies readonly ChartType[];

/**
 * The chart `type`s that draw ONE series whatever the widget's `dimensions` —
 * the single-series set. One exported constant, and the only list of it in
 * this package: {@link checkDashboardWidgetChartMeasureArity} reads it, that
 * check's refusal text reads it, the `values` doc string reads it, and the
 * report's chart reads it too — `ReportSchema` refuses a `chart.seriesBy`
 * split on any of these types, since the split derives one series per value
 * and these types draw one. Import it; ⛔ never restate it.
 *
 * Measured in objectui's shared chart renderer (`AdvancedChartImpl` in
 * `@object-ui/plugin-charts`; recorded in `packages/spec/liveness/dashboard.json`,
 * row `widgets.values`): the
 * `pie` / `donut`, `funnel`, `treemap` and `sankey` arms each bind
 * `series[0]?.dataKey` and read no other series, so a widget of one of these
 * types WITH a dimension draws its first measure per bucket and drops every
 * other one, although the dataset widget hands each measure on as a series. The
 * other two types the dimensionless arm refuses sit outside it: `radar` draws
 * every series, and `scatter` refuses a second series out loud, on the chart.
 *
 * Every member is outside {@link DASHBOARD_WIDGET_MULTI_MEASURE_TYPES} and the
 * metric family, so on a DIMENSIONLESS widget the dimensionless arm already
 * answers for it; this set decides only the widget that declares a dimension.
 *
 * Shrinking is free and is the direction this constant moves, the mirror of the
 * multi-measure set's widening: a type whose renderer gains a declared rendering
 * for several measures WITH a dimension leaves here with no migration. ⛔ Never
 * remove a member to make a document parse — only when a renderer draws every
 * measure.
 */
export const SINGLE_SERIES_CHART_TYPES = [
  'pie',
  'donut',
  'funnel',
  'treemap',
  'sankey',
] as const satisfies readonly ChartType[];

/**
 * objectui#8894 ruling D, applied to the chart families — a chart widget
 * declares two or more measures only on a type that renders them. One check,
 * two arms:
 *
 *  - the DIMENSIONLESS arm: with no dimension, several measures only on a type
 *    in {@link DASHBOARD_WIDGET_MULTI_MEASURE_TYPES};
 *  - the SINGLE-SERIES arm: on a type in {@link SINGLE_SERIES_CHART_TYPES}
 *    (`pie` / `donut` / `funnel` / `treemap` / `sankey`), one measure whatever
 *    the dimension.
 *
 * It was exported as `checkDashboardWidgetDimensionlessMeasureArity` until the
 * second arm landed. That name said a widget WITH a dimension was outside the
 * check, which stopped being true, and a name is the first thing a reader — or
 * a mirror deciding which exports to chain — reasons from.
 *
 * ## What was wrong
 *
 * `values` is `z.array(z.string()).min(1)`, and outside the metric family it has
 * no upper bound at all. With NO dimension, `pie`, `donut`, `funnel`, `scatter`,
 * `radar`, `treemap` and `sankey` have one mark to draw and drew `values[0]`: the
 * rest were selected, queried, and dropped on the floor by the renderer. Every
 * door accepted the document. That is the declared≠delivered shape ADR-0049
 * exists to end, and it is the case ruling D judged — 「协议不正确的应该先修改协议」:
 * the protocol is fixed where it admits measures a widget type cannot render,
 * rather than a display semantics being invented for `values[1..]`.
 *
 * A dimension does not rescue five of them. A `pie` with `dimensions: ['stage']`
 * and `values: ['revenue', 'cost']` drew one slice per stage for `revenue` and no
 * trace of `cost` (objectui#11417's rendered probe), because the renderer binds
 * the first series on those arms ({@link SINGLE_SERIES_CHART_TYPES} carries the
 * reading). Triage's ruling there extended this rule to the dimensioned arm for
 * those five — the spec refuses, the renderer does not invent: a pie of several
 * measures has zero measured pull.
 *
 * ## The rule, exactly
 *
 * Both arms first require that `values` carries two or more measures and that
 * `type` is a declared `ChartTypeSchema` member outside the metric family — that
 * family is refused by {@link checkDashboardWidgetMetricMeasureArity} already, at
 * any dimensionality, and a second issue on the same `values` would change that
 * existing refusal from one issue to two. Then:
 *
 *  1. **Dimensionless arm** — `dimensions` is absent or empty, and `type` is
 *     outside {@link DASHBOARD_WIDGET_MULTI_MEASURE_TYPES}. "Outside the metric
 *     family and the multi-measure set" is computed from `ChartTypeSchema` and
 *     the two sets, so no third list exists to drift.
 *  2. **Single-series arm** — `dimensions` is declared and non-empty, and `type`
 *     is in {@link SINGLE_SERIES_CHART_TYPES}.
 *
 * At most ONE `custom` issue at `values`, naming the widget's `id`, the count and
 * the type. The arms are exclusive on `dimensions`, so a dimensionless `pie`
 * keeps the dimensionless refusal word for word; the single-series refusal says
 * the type draws one series whatever its `dimensions`. Both steer to the shapes
 * that DO render several measures: `table`, a bar-family type, or one widget per
 * measure.
 *
 * Same spelling as the metric check and for the same measured reason: an
 * object-level check on the strict object, attached by identifier, not a
 * per-`type` union arm — a union collapses every other diagnostic on this door
 * into one bare `Invalid input` (the metric check's docblock carries the table).
 *
 * ## What this check deliberately does NOT reach
 *
 *  1. **`scatter` and `radar` WITH a dimension.** Two measures on either parse
 *     exactly as before — `radar` draws every series, `scatter` says out loud
 *     that it draws one, and the ruling named the five. Every member of
 *     {@link DASHBOARD_WIDGET_MULTI_MEASURE_TYPES} parses as before WITH a
 *     dimension too.
 *  2. **The EMPTY and the single `values`.** `values: []` keeps the field's own
 *     `too_small`, and one measure is the legal document on every type.
 *  3. **A widget that declares no `type`.** It resolves to `metric`, a family
 *     member, so it is the metric check's to refuse, not this one's.
 *  4. **A `type` outside `ChartTypeSchema`.** Through this schema's door zod
 *     treats that `invalid_value` as aborting and the check never runs. For a
 *     mirror that re-attaches this export onto a WIDER type enum (objectui adds
 *     `list` / `custom` and its component widget types), condition 3 keeps the
 *     export from judging types the spec does not declare: it refuses exactly what
 *     the spec's door refuses, never more and never less.
 *  5. **Whether the measures EXIST in the bound dataset.** A fact about the
 *     dataset, unreachable from this schema.
 *  6. **objectui's CLIENT-SIDE authoring door**, a `.shape` mirror that runs only
 *     the checks it imports and chains: until it chains this export, its editor
 *     keeps accepting a two-measure `pie`, with or without a dimension, and the
 *     author meets the refusal at PUBLISH.
 */
export function checkDashboardWidgetChartMeasureArity(
  widget: { id?: unknown; type?: unknown; dimensions?: unknown; values?: unknown },
  ctx: z.RefinementCtx,
): void {
  const values = widget.values;
  // Not an array, empty, or one measure: the field's own `.min(1)` owns the
  // first two verdicts and one measure is legal on every type. Non-coverage 2.
  if (!Array.isArray(values) || values.length <= 1) return;

  // `?? WIDGET_TYPE_DEFAULT` is UNREACHABLE through this schema's own door —
  // zod applies `type`'s default before object-level checks. It is here for the
  // mirror whose `type` carries no default, so the export never judges a
  // typeless widget differently from the door it is exported from: the default
  // is a metric-family member, which returns just below.
  const type = widget.type ?? WIDGET_TYPE_DEFAULT;
  if (typeof type !== 'string') return;
  // The metric family is the sibling check's, at every dimensionality.
  if ((SINGLE_MEASURE_WIDGET_TYPES as readonly string[]).includes(type)) return;
  // A type the spec does not declare is not this export's to judge. Non-coverage 4.
  if (!(ChartTypeSchema.options as readonly string[]).includes(type)) return;

  const widgetName = typeof widget.id === 'string' && widget.id.length > 0
    ? '`' + widget.id + '`'
    : 'this widget';

  // Arm 2, the single-series arm: a declared dimension. Through this door a
  // non-array `dimensions` is the field's own `invalid_type` and the check never
  // runs; called directly, anything but absent-or-empty counts as declared, since
  // these types draw one series whatever the dimension is.
  const dimensions = widget.dimensions;
  if (dimensions !== undefined && !(Array.isArray(dimensions) && dimensions.length === 0)) {
    if (!(SINGLE_SERIES_CHART_TYPES as readonly string[]).includes(type)) return;
    const singleSeriesTypes = SINGLE_SERIES_CHART_TYPES.map((t) => '`' + t + '`').join(' / ');
    ctx.addIssue({
      code: 'custom',
      path: ['values'],
      message:
        'Widget ' + widgetName + ' declares ' + values.length + ' measures on `type: '
        + `'${type}'`
        + '`, a single-series type (' + singleSeriesTypes + ') that draws ONE series whatever its '
        + '`dimensions`: it binds `values[0]`, and every measure after it is queried and then '
        + 'dropped on the floor by the renderer. '
        + "Write `type: 'table'` for a column per measure, or a bar-family type (`bar` / `column` / "
        + '`horizontal-bar`) for one bar per measure in each category — or keep `type: '
        + `'${type}'`
        + '` and give each measure its own widget, with its own `id` (and `layout`, if you pin '
        + 'positions).',
    });
    return;
  }

  // Arm 1, the dimensionless arm: nothing to split by, so several measures only
  // on a type that declares a rendering for them.
  if ((DASHBOARD_WIDGET_MULTI_MEASURE_TYPES as readonly string[]).includes(type)) return;
  const multiMeasureTypes = DASHBOARD_WIDGET_MULTI_MEASURE_TYPES.map((t) => '`' + t + '`').join(' / ');

  ctx.addIssue({
    code: 'custom',
    path: ['values'],
    message:
      'Widget ' + widgetName + ' declares ' + values.length + ' measures with no `dimensions` on `type: '
      + `'${type}'`
      + "`, and that type declares no rendering for several measures without a dimension: with "
      + 'nothing to split by it draws `values[0]`, and every measure after it is queried and then '
      + 'dropped on the floor by the renderer. The types that DO render several measures on a '
      + 'dimensionless widget are ' + multiMeasureTypes + '. '
      + "Write `type: 'table'` for a row of measures, or a bar-family type (`bar` / `column` / "
      + '`horizontal-bar`) for one bar per measure — or keep `type: '
      + `'${type}'`
      + '` and give each measure its own widget, with its own `id` (and `layout`, if you pin '
      + 'positions).',
  });
}

/**
 * A widget declares an `emptyState` only where the renderer can draw it.
 *
 * A widget that draws one number has no empty state: with no records the number
 * is `0`, which is a value. By type that is the metric family. By shape it is a
 * widget with no `dimensions`, except two or more `values` on a type in
 * {@link DASHBOARD_WIDGET_MULTI_MEASURE_TYPES}: that one is drawn as a table or
 * a chart, and it is empty wherever the driver answers no totals row over no
 * records (MongoDB groups nothing into nothing). A text on a one-number widget
 * would parse and never be shown, the declared ≠ delivered shape ADR-0049 ends,
 * so it is refused at the key. The renderer's own side of the line is
 * `isMetric` in objectui's `DatasetWidget`.
 *
 * Attached by identifier and exported like the three checks above, for the
 * mirror that rebuilds this object from its `.shape`; `?? WIDGET_TYPE_DEFAULT`
 * is there for a mirror whose `type` carries no default. The shape half judges
 * every `type`, a mirror's own `list` / `custom` too: with no dimension the
 * renderer draws those as one number as well.
 */
export function checkDashboardWidgetEmptyState(
  widget: { id?: unknown; type?: unknown; dimensions?: unknown; values?: unknown; emptyState?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (widget.emptyState === undefined) return;
  const type = widget.type ?? WIDGET_TYPE_DEFAULT;
  if (typeof type !== 'string') return;

  const isMetricType = (SINGLE_MEASURE_WIDGET_TYPES as readonly string[]).includes(type);
  const hasDimension = Array.isArray(widget.dimensions) && widget.dimensions.length > 0;
  const drawsEveryMeasure = (DASHBOARD_WIDGET_MULTI_MEASURE_TYPES as readonly string[]).includes(type)
    && Array.isArray(widget.values) && widget.values.length > 1;
  if (!isMetricType && (hasDimension || drawsEveryMeasure)) return;

  const widgetName = typeof widget.id === 'string' && widget.id.length > 0
    ? '`' + widget.id + '`'
    : 'this widget';
  ctx.addIssue({
    code: 'custom',
    path: ['emptyState'],
    message:
      'Widget ' + widgetName + ' declares `emptyState`, and it is never empty: '
      + (isMetricType ? "`type: '" + type + "'`" : 'with no `dimensions` it')
      + ' draws one number, and that number is 0 when there are no records'
      + ', so the text would never be shown. Delete `emptyState`, or show the records as a list or a chart: '
      + "a `type` such as `'table'` or `'bar'` with at least one entry in `dimensions`."
      + (type === WIDGET_TYPE_DEFAULT
        ? ' (`' + WIDGET_TYPE_DEFAULT + '` is also what a widget that declares no `type` resolves to.)'
        : ''),
  });
}

/**
 * The prescription each structural `chartConfig` key carries on a dashboard
 * widget. One builder rather than four literals, because all four refusals say
 * the same thing and differ only in the key and in where the intent belongs —
 * and because `retired-key-migrate-sentence.test.ts` pins the closing sentence
 * class-wide, so one spelling is one thing to keep right.
 *
 * ⚠️ The version sentence names the **npm release** this ships in, never the
 * protocol major (ADR-0087, its 2026-09-13 amendment, 「the level half」):
 * the migration entries below are numbered at protocol 18 while
 * `@objectstack/spec` is on the 17.x line, and the two differ by construction
 * while the launch window holds.
 */
const WIDGET_CHART_STRUCTURE_RETIRED = (key: string, carried: string, instead: string): string =>
  '`dashboard.widgets[].chartConfig.' + key + '` was removed in @objectstack/spec 17.5.0 '
  + '(ADR-0021 · ADR-0049 D2) — on a dataset-bound widget the dataset already decides ' + carried
  + ', so the authored value could only agree with the dataset selection or silently '
  + 'disagree with it. Delete the key. ' + instead
  + ' The key is NOT gone from the chart config itself: it stays authorable on the react '
  + '`<ObjectChart>` tier, where the chart is bound to inline `data` and there is no dataset '
  + 'to derive it from. '
  + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.';

/**
 * `dashboard.widgets[].chartConfig` — the chart config as a DATASET-BOUND
 * widget may author it (maintainer ruling 2026-09-12, decision batch #121
 * item 1, verbatim 「同意」).
 *
 * ## The ownership split this shape encodes
 *
 * ADR-0021 made the dataset the single author-facing analytics shape on this
 * face: `DashboardWidgetSchema.dataset` is REQUIRED, so **every** dashboard
 * widget is dataset-bound and the dataset owns the structure — which series
 * exist, and which column each one reads. What is left for `chartConfig` is
 * APPEARANCE: `title`, `subtitle`, `description`, `colors`, `height`,
 * `showLegend`, `showDataLabels`, `annotations`, `interaction`. That is the
 * division every mainstream BI product draws between its field well and its
 * format pane, and this shape is where the protocol states it.
 *
 * So the four structural keys are tombstoned HERE and only here:
 *
 * | key | what the dataset owns instead |
 * |---|---|
 * | `type` | the widget's own `type` — the SDUI family discriminator |
 * | `xAxis` | `dimensions` — the dataset dimension the category axis plots |
 * | `yAxis` | `values` — the dataset measures the value axis plots |
 * | `series` | `values` (+ `dimensions` for a split) — series MEMBERSHIP |
 *
 * ## Why a per-carrier shape and not a tombstone on `ChartConfigSchema`
 *
 * The base shape has three carriers and the answer is not the same on all
 * three. A react `<ObjectChart data={…}>` has no dataset to derive anything
 * from, so its axes are the author's and stay exactly as they are — ruling
 * item 1 says so in as many words ("On an inline-data chart the author's axes
 * apply as today"), and `react-blocks.ts` publishes all four keys in that
 * block's `dataProps`. A tombstone on the base shape would take them from that
 * tier too. `ReportChartSchema` is the precedent for the spelling: it is a
 * `.extend()` of the same base that re-declares `xAxis`/`yAxis` for ITS
 * carrier, and strictness rides the extend.
 *
 * ## What this costs, stated rather than discovered
 *
 * `xAxis`/`yAxis`/`series` carried presentation as well as binding —
 * `ChartAxis.title`/`format`/`min`/`max`/`showGridLines`, `ChartSeries.label`/
 * `color`/`type`/`stack`. objectui merged that presentation onto the derived
 * bindings (`mergeAuthoredPresentation`), dropping `ChartAxis.field` and
 * `ChartSeries.name` — the two binding keys — on the way through. Refusing the
 * keys by name takes the presentation with the binding, and the combo chart a
 * dataset-bound widget could author through `series[].type` goes with it. The
 * ruling weighed that against a live silent-column-switch hole (an authored
 * `yAxis[].field` synthesised a series and could re-point a dataset-bound
 * series at another column, with the chart still drawing) and chose the
 * refusal. The D3 semantic entry
 * `dashboard-widget-chart-config-structure-refused` is the structured TODO
 * that names what each key carried, so an operator can move the intent into
 * the dataset selection.
 */
export const DashboardWidgetChartConfigSchema = lazySchema(() => ChartConfigSchema.extend({
  type: retiredKey(WIDGET_CHART_STRUCTURE_RETIRED(
    'type',
    'nothing about the chart family — the WIDGET\'s own `type` does, and it always won: '
    + 'the dashboard renderer maps the widget type to the chart family and never reads this key',
    'Write the family on the widget instead: `type: \'line\'` beside `dataset`, not inside '
    + '`chartConfig`.',
  )),
  xAxis: retiredKey(WIDGET_CHART_STRUCTURE_RETIRED(
    'xAxis',
    'which column the category axis plots — it is the dataset DIMENSION the widget selects',
    'Select the dimension instead: `dimensions: [\'stage\']` on the widget. Axis APPEARANCE '
    + '(title, number format, min/max, grid lines, log scale) has no home on a dataset-bound '
    + 'widget — the dataset\'s dimension declaration is what labels and formats the axis.',
  )),
  yAxis: retiredKey(WIDGET_CHART_STRUCTURE_RETIRED(
    'yAxis',
    'which columns the value axis plots — they are the dataset MEASURES the widget selects',
    'Select the measures instead: `values: [\'amount\']` on the widget, one entry per mark. '
    + 'A second axis is a second measure, not a second axis declaration.',
  )),
  series: retiredKey(WIDGET_CHART_STRUCTURE_RETIRED(
    'series',
    'which series exist and which column each one reads — series membership follows from the '
    + 'measures in `values` and the split in `dimensions`',
    'Select the measures and the split instead: `values` declares one series per measure and a '
    + 'second `dimensions` entry splits them. Per-series appearance (label, colour, mark type, '
    + 'stacking) is not authorable on a dataset-bound widget; `colors` on this same chart config '
    + 'is the palette channel that remains.',
  )),
}).describe(
  'Chart APPEARANCE for a dataset-bound widget (ADR-0021): title, subtitle, description, '
  + 'colors, height, legend, data labels, annotations and interaction. The dataset decides '
  + 'which series exist and which column each one reads, so `type`, `xAxis`, `yAxis` and '
  + '`series` are refused here — write them as the widget\'s own `type` and its `dimensions` / '
  + '`values` selection.',
));

/**
 * Dashboard Widget Schema
 * A single component on the dashboard grid.
 *
 * **A viewer who may not read a tile's data does not see the tile.** Outside
 * design mode, a dataset-bound widget whose query the server refuses as a read
 * refusal (403 `PERMISSION_DENIED`) is left out of the dashboard for that
 * viewer; no key declares it, and the server's refusal is the only verdict
 * (the renderer never guesses a permission). In design mode the widget stays
 * and shows its no-access state, so the author can still select it.
 * `requiresObject` / `requiresService` keep their install-only meaning: they
 * gate a widget on what is INSTALLED, never on who is viewing.
 *
 * Strict since the ADR-0021 cutover; since #6619 strict through the SHARED
 * `strictObject` template rather than a hand-written `$ZodErrorMap`. The three
 * prescriptions are unchanged in wording ({@link WIDGET_GUIDANCE_SETS}); what
 * the fold adds is the rename channel the bespoke map never had — `titel`,
 * `datset`, `dimension`, `option` now resolve to the declared key instead of
 * being echoed back with nothing but the history sentence.
 */
export const DashboardWidgetSchema = lazySchema(() => strictObject({
  surface: 'this dashboard widget',
  history: WIDGET_HISTORY,
  guidanceSets: WIDGET_GUIDANCE_SETS,
}, {
  /** Unique widget identifier (snake_case, used for targetWidgets references) */
  id: SnakeCaseIdentifierSchema.describe('Unique widget identifier (snake_case)').meta({ title: 'Widget ID' }),

  /** Widget Title */
  title: I18nLabelSchema.optional().describe('Widget title').meta({ title: 'Title' }),

  /** Widget Description (displayed below the title) */
  description: I18nLabelSchema.optional().describe('Widget description text below the header').meta({ title: 'Description' }),

  /**
   * What the widget says in place of its rows when its query answers none: the
   * list view's own {@link EmptyStateSchema}, BY REFERENCE. It is for the widget
   * where empty is the good answer ("Nothing has to be counted again"), which
   * only the app knows; a widget that declares none shows the platform's
   * default words. A failed query shows its error, never this text. Refused
   * where the widget draws one number: {@link checkDashboardWidgetEmptyState}.
   */
  emptyState: EmptyStateSchema.optional()
    .describe(
      'What the widget shows in place of its rows when there are none: `{ title, message, icon, link }`, the list '
      + 'view\'s own empty-state shape. For a list where empty is the good answer, such as overdue tasks. With none '
      + 'declared, the widget shows the platform\'s default text. Refused on a widget that draws one number, which '
      + 'is 0 and never empty: a metric-family `type`, or no `dimensions` (unless the widget draws two or more '
      + '`values` as a table or a chart).',
    )
    .meta({ title: 'Empty State' }),
  
  /** Visualization Type */
  type: ChartTypeSchema.default(WIDGET_TYPE_DEFAULT).describe('Visualization type').meta({ title: 'Visualization Type' }),
  
  /**
   * Chart APPEARANCE — the author's half of a dataset-bound chart (ADR-0021;
   * maintainer ruling 2026-09-12, decision batch #121 item 1).
   *
   * The dataset decides which series exist and which column each one reads;
   * this bag carries how they LOOK. `type`, `xAxis`, `yAxis` and `series` are
   * refused here by name and each refusal points at the dataset selection that
   * owns it — see {@link DashboardWidgetChartConfigSchema}.
   */
  chartConfig: DashboardWidgetChartConfigSchema.optional()
    .describe(
      'Chart appearance: title, subtitle, description, colors, height, legend, data labels, '
      + 'annotations, interaction. The bound dataset decides which series exist and which '
      + 'column each one reads (ADR-0021), so `type` (the widget\'s own `type` wins), `xAxis`, '
      + '`yAxis` and `series` are refused here — select `dimensions` / `values` instead.',
    )
    .meta({ title: 'Chart Configuration' }),

  /** Color variant for the widget (e.g., KPI card accent color) */
  colorVariant: WidgetColorVariantSchema.optional().describe('Widget color variant for theming').meta({ title: 'Color Variant' }),

  /**
   * Runtime capability gate — widget is hidden when the named object is
   * not registered in the runtime's SchemaRegistry. Mirrors
   * `NavigationItem.requiresObject` so cloud-only widgets (e.g. those
   * keyed on `sys_app` / `sys_package_installation`) silently disappear
   * in single-environment runtimes instead of rendering a 404 error.
   * Set explicitly to the dataset's base object when the widget should be
   * gated on that object's availability.
   *
   * An install gate only, never a viewer gate: a viewer the server refuses a
   * read of the widget's data is handled without this key (the widget is left
   * out for that viewer outside design mode — see the schema's docblock).
   */
  requiresObject: z.string().optional().describe('Hide the widget unless the named object is registered — an install gate, not a viewer gate. Outside design mode, a dataset-bound widget whose query the server refuses as a read refusal (403 PERMISSION_DENIED) is left out of the dashboard for that viewer with no key.').meta({ title: 'Requires Object' }),

  /**
   * Runtime capability gate — widget is hidden when the named kernel
   * service is not registered. Mirrors `NavigationItem.requiresService`.
   */
  requiresService: z.string().optional().describe('Hide the widget unless the named kernel service is registered').meta({ title: 'Requires Service' }),

  /**
   * Presentation-scope filter (MongoDB-style), ANDed into the dataset query as
   * `runtimeFilter`. [#20116] It is charted through the analytics `where` door
   * like a dataset's own `filter`, so it is an analytics carrier: a comparand
   * that door refuses INSIDE a nested relation
   * (`{ acct: { stage: { $in: ['won', null] } } }`) is refused on save too —
   * see {@link analyticsCarrierFilter} (`./analytics-carrier-filter.ts`).
   */
  filter: analyticsCarrierFilter().describe('Presentation-scope filter (runtimeFilter)').meta({ title: 'Filter' }),

  /**
   * Period-over-period comparison window.
   *
   * When set, the runtime runs a second query against a shifted time window
   * and attaches a `<measure>__compare` column per selected measure; metric
   * widgets show a secondary value + arrow, chart widgets render a
   * muted/dashed overlay series.
   *
   * - `kind: 'previousPeriod'` — the window just before the resolved one. A
   *   window of whole calendar months (a month, a quarter, a year) steps back by
   *   that many months, so March is compared with February; any other window (a
   *   week, the last 30 days, a hand-picked range) steps back by its number of
   *   days. Only the days are read: a rolling window that covers exactly whole
   *   months is compared as whole months. The rule is `previousWindow`
   *   (`shared/previous-window.ts`).
   * - `kind: 'previousYear'` — the same window shifted back one calendar year.
   * - `dimension` — OPTIONAL. Which time dimension's window to shift; omit it
   *   and the executor resolves it (see below).
   *
   * ## Why this shape (#5011)
   *
   * This is a **thin projection of `DatasetSelection.compareTo`**
   * (`contracts/analytics-service.ts`) — the one comparison contract the
   * analytics executor actually implements. Until #5011 the widget declared a
   * different vocabulary from the executor and the two never met: the two
   * string arms were dropped on the floor by the dataset renderer (a
   * comparison silently absent from a widget whose author had asked for one)
   * and `{ offset }` was forwarded verbatim into a contract with no `offset`
   * in it, so the executor threw `compareTo requires a timeDimension
   * "undefined"` and the whole widget errored. Every arm was broken on the
   * ADR-0021 dataset path — the path this spec calls the single author-facing
   * analytics shape — while all three worked on the legacy inline chart path.
   * Same key, two fates, the failing one blessed.
   *
   * Converging on the executor's own words makes `declared = enforced` true by
   * construction rather than by vigilance: there is no widget-side vocabulary
   * left to drift. It also leaves the slot union-free, which matters more than
   * it looks — a union collapses into one bare `Invalid input` on the wire
   * (#5014), so every curated message this campaign puts inside a union arm is
   * written for a reader who never receives it. A plain strict object's errors
   * reach the author.
   *
   * ## Resolving `dimension`
   *
   * Omit it and the EXECUTOR resolves it, by its own criterion: the selection's
   * time dimensions that carry a `dateRange`. Exactly one candidate is used;
   * zero or several is a loud error naming what it found. That rule lives in
   * `dataset-executor.ts` — deliberately at the producer of the comparison, not
   * as a renderer-side guess, so every caller gets the same answer or the same
   * error (PD #12).
   *
   * `{ offset: '7d' | '1M' | '1y' }` was REMOVED in the same change; see
   * `COMPARE_TO_OFFSET_RETIRED` below.
   */
  compareTo: strictObject({
    surface: 'this comparison window',
    history: DASHBOARD_HISTORY,
    // Near-misses for the two live keys. The `kind` entries are not invented:
    // #5042 curated `type`/`mode` here as guidance ("the comparison KIND is the
    // union itself, not a key"), i.e. it had already measured that authors
    // reach for those words on this slot. Now that `kind` IS the key, the same
    // claim becomes a faithful rename. The `dimension` entries name the
    // neighbouring vocabulary for "which date column": `dateRange.field` on the
    // dashboard filter bar and `timeDimensions[].dimension` on the wire.
    aliases: {
      type: 'kind',
      mode: 'kind',
      field: 'dimension',
      dateField: 'dimension',
      timeDimension: 'dimension',
    },
    guidance: {
      // The retired `{ offset }` arm and every word #5042 measured authors
      // spelling it with. All resolve to one prescription: an explicit-duration
      // shift has no executor behind it and never had one.
      offset: COMPARE_TO_OFFSET_RETIRED,
      period: COMPARE_TO_OFFSET_RETIRED,
      duration: COMPARE_TO_OFFSET_RETIRED,
      interval: COMPARE_TO_OFFSET_RETIRED,
      shift: COMPARE_TO_OFFSET_RETIRED,
      delta: COMPARE_TO_OFFSET_RETIRED,
      by: COMPARE_TO_OFFSET_RETIRED,
      amount: COMPARE_TO_OFFSET_RETIRED,
      value: COMPARE_TO_OFFSET_RETIRED,
      // Two real slots one level up, both easy to reach for from in here.
      granularity: 'a comparison window carries no granularity — it shifts a window, it does not bucket one. Date bucketing is `options.dateGranularity` on this widget (or the DATASET dimension\'s own `dateGranularity` default), and the comparison pass reuses whatever the primary pass resolved.',
      filter: '`filter` is the widget\'s own presentation-scope key, one level up — `compareTo` shifts whatever window that filter already resolves to. Move it out of `compareTo`.',
    },
    // The two spellings that really were legal until #5011 — and, being the
    // documented ones, overwhelmingly the shape an upgrading source carries.
    retiredForms: {
      previousPeriod: COMPARE_TO_STRING_RETIRED('previousPeriod'),
      previousYear: COMPARE_TO_STRING_RETIRED('previousYear'),
    },
  }, {
    /**
     * Which comparison window to run — the executor's own two kinds
     * (`DatasetCompareTo.kind`).
     */
    kind: z.enum(['previousPeriod', 'previousYear'])
      .describe('Comparison window: previousPeriod (just before this one: whole calendar months step back by that many months, any other window by its number of days) or previousYear (−1 calendar year)'),
    /**
     * The time dimension (by name) whose window is shifted. Omit it when the
     * selection has exactly one dated time dimension — the executor resolves it
     * and errors loudly, listing the candidates, when the choice is ambiguous
     * or there is nothing dated to shift.
     */
    dimension: z.string().optional()
      .describe('Time dimension to shift; omit when the selection has exactly one dated time dimension'),
  }).optional().describe('Period-over-period comparison window ({ kind, dimension? })').meta({ title: 'Compare To' }),

  /**
   * ADR-0021 — the semantic-layer `dataset` this widget binds to. The widget
   * selects the dataset's dimensions/measures BY NAME; the dataset owns the base
   * object, allowed joins, intrinsic filter, dimensions, and measures,
   * so numbers stay consistent across every surface. This is the single
   * author-facing analytics shape (the legacy inline `object` + `categoryField`
   * + `valueField` + `aggregate` query was removed in the single-form cutover).
   */
  dataset: SnakeCaseIdentifierSchema.describe('Dataset name to bind (ADR-0021)').meta({ title: 'Dataset' }),
  /** Dimension names (from the dataset) for X / group / split. */
  dimensions: z.array(z.string()).optional().describe('Dimension names — X/group/split').meta({ title: 'Dimensions' }),
  /**
   * Measure names (from the dataset) for the value axis.
   *
   * At least one, always. For the METRIC FAMILY — `metric` / `kpi` / `gauge` /
   * `solid-gauge` / `bullet`, and the `metric` default a widget with no `type`
   * resolves to — exactly one: those types render a single number and dropped
   * every measure after `values[0]` on the floor, so the second one is now a
   * parse error rather than a queried-and-discarded column
   * ({@link checkDashboardWidgetMetricMeasureArity}).
   *
   * With NO `dimensions`, two or more only on a type in
   * {@link DASHBOARD_WIDGET_MULTI_MEASURE_TYPES} — the types that render several
   * measures with nothing to split by; every other chart type drew `values[0]`
   * and dropped the rest. And on a SINGLE-SERIES type —
   * {@link SINGLE_SERIES_CHART_TYPES}: `pie` / `donut` / `funnel` / `treemap` /
   * `sankey` — exactly one WITH a dimension too, because those draw one series
   * whatever the dimension ({@link checkDashboardWidgetChartMeasureArity}).
   */
  values: z.array(z.string()).min(1)
    .describe(
      'Measure names — Y (at least one; exactly one on the metric/kpi/gauge/solid-gauge/bullet family '
      + 'and on the single-series '
      + SINGLE_SERIES_CHART_TYPES.join('/')
      + '; with no dimensions, two or more only on '
      + DASHBOARD_WIDGET_MULTI_MEASURE_TYPES.join('/')
      + ')',
    )
    .meta({ title: 'Values' }),

  /**
   * Layout Position (React-Grid-Layout style)
   * x: column (0-11)
   * y: row
   * w: width (1-12)
   * h: height
   *
   * OPTIONAL — when omitted, the renderer auto-flows the widget into the grid
   * (DashboardGridLayout falls back to `x: (i % 4) * 3, y: Math.floor(i/4) * 4,
   * w: 3, h: 4`). The Studio dashboard designer adds widgets WITHOUT a layout
   * and relies on this auto-flow; requiring `layout` here made every
   * designer-authored dashboard fail validation (422 on draft save, Publish
   * disabled) even though it rendered correctly. Authors may still pin an
   * explicit grid position; absence means "auto-place".
   */
  layout: strictObject({
    surface: 'this widget layout box',
    history: DASHBOARD_HISTORY,
    // React-Grid-Layout's own vocabulary is the competing contract here, and it
    // is the one an author (or an LLM) will already know: RGL declares
    // `minW`/`maxW`/`minH`/`maxH`/`static`/`isDraggable`/`isResizable` beside
    // the same four letters. The renderer reads ONLY `{x, y, w, h}` (and
    // auto-flows when the box is absent), so the rest are named rather than
    // suggested — a rename would map a real RGL constraint onto an unrelated
    // position key.
    aliases: {
      col: 'x',
      column: 'x',
      left: 'x',
      row: 'y',
      top: 'y',
      width: 'w',
      cols: 'w',
      colSpan: 'w',
      height: 'h',
      rows: 'h',
      rowSpan: 'h',
    },
    guidance: {
      minW: 'a widget layout box is exactly `{ x, y, w, h }`. React-Grid-Layout\'s size CONSTRAINTS (`minW`/`maxW`/`minH`/`maxH`) are not part of the metadata contract — the dashboard grid sizes by `columns` + `gap` on the dashboard and this box on the widget.',
      maxW: 'a widget layout box is exactly `{ x, y, w, h }`. React-Grid-Layout\'s size CONSTRAINTS (`minW`/`maxW`/`minH`/`maxH`) are not part of the metadata contract — the dashboard grid sizes by `columns` + `gap` on the dashboard and this box on the widget.',
      minH: 'a widget layout box is exactly `{ x, y, w, h }`. React-Grid-Layout\'s size CONSTRAINTS (`minW`/`maxW`/`minH`/`maxH`) are not part of the metadata contract — the dashboard grid sizes by `columns` + `gap` on the dashboard and this box on the widget.',
      maxH: 'a widget layout box is exactly `{ x, y, w, h }`. React-Grid-Layout\'s size CONSTRAINTS (`minW`/`maxW`/`minH`/`maxH`) are not part of the metadata contract — the dashboard grid sizes by `columns` + `gap` on the dashboard and this box on the widget.',
      static: 'a widget layout box is exactly `{ x, y, w, h }`. React-Grid-Layout\'s interaction flags (`static`/`isDraggable`/`isResizable`) are the DESIGNER\'s runtime state, not authored metadata — omit the box entirely to let the grid auto-flow the widget.',
      isDraggable: 'a widget layout box is exactly `{ x, y, w, h }`. React-Grid-Layout\'s interaction flags (`static`/`isDraggable`/`isResizable`) are the DESIGNER\'s runtime state, not authored metadata — omit the box entirely to let the grid auto-flow the widget.',
      isResizable: 'a widget layout box is exactly `{ x, y, w, h }`. React-Grid-Layout\'s interaction flags (`static`/`isDraggable`/`isResizable`) are the DESIGNER\'s runtime state, not authored metadata — omit the box entirely to let the grid auto-flow the widget.',
      i: 'React-Grid-Layout keys an item by `i`; this box does not carry an id — the widget\'s own `id` (one level up) is the key. Remove it.',
    },
  }, {
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
  }).optional().describe('Grid layout position (auto-flowed when omitted)').meta({ title: 'Layout' }),
  
  /** Widget specific options (colors, legend, etc.) — see {@link DashboardWidgetOptionsSchema}. */
  options: DashboardWidgetOptionsSchema.optional().describe('Widget specific configuration').meta({ title: 'Options' }),

  /**
   * Per-widget bindings from a dashboard-level filter (referenced by its
   * `name`, or the reserved name `"dateRange"` for the built-in date range)
   * to one of THIS widget's fields (framework#2501):
   * - string → apply the filter to that field (e.g. `{ dateRange: 'signed_at' }`)
   * - false  → opt this widget out of that filter
   * - absent → default binding: the filter's own `field`
   *   (dateRange: `dateRange.field ?? 'created_at'`)
   *
   * Every key must name a filter the dashboard declares — a `globalFilters`
   * entry's `name` (its `field` when unnamed), or `dateRange` when the
   * dashboard declares `dateRange` (a `globalFilters` entry keyed `dateRange`
   * beside it is refused, so that key always means the built-in date range
   * there). The runtime reads a binding by the declared
   * filter's name, so any other key is never read; the lint rule
   * `dashboard-filter-binding-unknown` (severity error) refuses it at
   * `os validate` / `os build` and at the metadata publish door.
   */
  filterBindings: z.record(z.string(), z.union([z.string(), z.literal(false)])).optional()
    .describe("Per-widget dashboard-filter bindings: filter name → this widget's field, or false to opt out. Each key must name a filter the dashboard declares (dateRange only when declared); lint rule dashboard-filter-binding-unknown refuses any other")
    .meta({ title: 'Filter Bindings' }),

  /**
   * Rule ids of build diagnostics intentionally suppressed on this widget
   * (e.g. `'table-count-only'` when a single-row summary table is deliberate).
   * Consumed by `objectstack build` / `objectstack lint`; no runtime effect.
   */
  suppressWarnings: z.array(z.string()).optional().describe('Build diagnostic rule ids suppressed on this widget').meta({ title: 'Suppress Warnings' }),

  // ADR-0021 single-form: every widget binds a `dataset` and selects `values`
  // (both required above) — there is no inline-query shape to disambiguate.
  //
  // ADR-0021 endpoint (framework#3251, protocol 16 `step16`): `strictObject`
  // rejects undeclared top-level keys instead of silently stripping them. A
  // hallucinated or legacy key is a deterministic author-time error (CI) rather
  // than a silent no-op a human reviewer would miss. `options` stays the
  // free-form escape hatch for renderer-specific extras — which is exactly why
  // the one member of it that only ONE widget type reads needs the check below:
  // an open bag cannot refuse a key by being strict, so the key is gated
  // against its sibling `type` instead.
})
  // ADR-0049 enforce-or-remove on `options.stageOrder`. Attached by identifier
  // rather than inlined, the way `GlobalFilterSchema` attaches its own check:
  // the exported function IS the rule this door runs.
  .superRefine(checkDashboardWidgetStageOrder)
  // objectui#8894 ruling D — the metric FAMILY takes exactly one measure. Same
  // idiom, same reason: `values`'s arity is decided by its sibling `type` one
  // level up, so the rule has to run where both keys are in scope.
  .superRefine(checkDashboardWidgetMetricMeasureArity)
  // Ruling D's principle on the chart families — a dimensionless widget takes
  // several measures only on a type in `DASHBOARD_WIDGET_MULTI_MEASURE_TYPES`,
  // and a single-series type (`pie` / `donut` / `funnel` / `treemap` /
  // `sankey`) takes one whatever its dimension. Three siblings decide it
  // (`dimensions`, `values`, `type`), so it too runs at the object, attached by
  // identifier.
  .superRefine(checkDashboardWidgetChartMeasureArity)
  // A widget that draws one number is never empty, so it takes no text for it.
  .superRefine(checkDashboardWidgetEmptyState));

/**
 * Dashboard date-range presets — the named windows a dashboard date filter may
 * select, in the display order the filter bar offers them.
 *
 * The vocabulary's single source of truth (#4614) now lives in
 * `../data/date-range-presets.ts` — re-exported here so every existing `ui`
 * importer keeps working. #8793 moved the declaration: `data/filter.zod.ts`
 * REFUSES these names as bare ordering comparands (the #8690 C half) and
 * cannot import them from `ui/` without a cycle (this file already imports
 * `data/filter.zod.ts`). The list itself, the drift history that made it a
 * single source, and the macro-window prescriptions are all documented at the
 * new home.
 */
export { DATE_RANGE_PRESETS, type DateRangePreset } from '../data/date-range-presets';

/**
 * What `dashboard.dateRange.defaultRange` accepts: every preset, plus the
 * `custom` sentinel.
 *
 * `custom` is deliberately NOT a member of {@link DATE_RANGE_PRESETS} — it names
 * no window. It means "open the from/to picker with no preset applied", so it
 * carries no bounds and resolves to no range. That distinction is load-bearing
 * in both directions: `defaultRange: 'custom'` is a legitimate dashboard
 * declaration, while a `globalFilters` date filter defaulting to `'custom'` is
 * not — a bare filter value gives the sentinel no from/to to hand over. The
 * `superRefine` on {@link GlobalFilterSchema} therefore checks the presets
 * alone, and this list exists so `defaultRange`'s accepted set is left exactly
 * as it was by the extraction.
 */
export const DATE_RANGE_DEFAULT_RANGES = [...DATE_RANGE_PRESETS, 'custom'] as const;

export type DateRangeDefaultRange = (typeof DATE_RANGE_DEFAULT_RANGES)[number];

// [#40029] Declared in the zod-free `./dashboard-date-range-default`, so a browser's first load reads it
// without the schema graph; `@objectstack/spec/browser-safe` serves the same binding.
export { DASHBOARD_DATE_RANGE_DEFAULT_RANGE } from './dashboard-date-range-default';

/**
 * ISO calendar date, optionally carrying a time part — `2026-01-15`,
 * `2026-01-15T08:30:00Z`. Deliberately narrower than `Date.parse`, which also
 * accepts locale prose (`March 5, 2026`) and bare years (`2026`); neither is a
 * value a backend compares a date column against usefully.
 *
 * Mirrors the accepted set of objectui's `isUsableDateString`, so this schema
 * never rejects a spelling the renderer resolves correctly.
 */
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** True for `'{today}'` / `'${30_days_ago}'` — a wrapped, KNOWN macro token. */
function isDateMacroPlaceholder(value: string): boolean {
  const m = value.match(DATE_MACRO_WRAPPED_RE);
  return !!m && isDateMacroToken(m[1]);
}

/**
 * [#4614] The `type: 'date'` ⇄ `defaultValue` vocabulary check attached to
 * {@link GlobalFilterSchema} — a date filter's default is checked against the
 * vocabulary that can actually resolve it.
 *
 * Why this filter type and not the built-in `dateRange`: `dateRange`'s
 * `defaultRange` has always been an enum, so a typo there was already an
 * author-time error. A `globalFilters` entry of `type: 'date'` was the
 * asymmetric half — `defaultValue` is `string | number | boolean`, so a bare
 * preset name is the ONLY spelling available, and nothing checked it. An
 * unknown name then failed SILENTLY and late: the renderer cannot lift it to a
 * range, falls through to "a bare string date means equality on that day", and
 * emits `created_at = 'last_7_dayz'` — a condition no row matches, which the
 * backend answers `200 OK` with a zero. Every tile reads 0 and the filter bar
 * shows "All time", so the dashboard looks deliberately empty rather than
 * misconfigured. That is the failure this moves to parse time.
 *
 * Exported (#16489, the spec half of objectui#7715) so a downstream mirror
 * that spreads `GlobalFilterSchema.shape` — which carries the FIELDS by
 * reference and drops every object-level check — can re-attach exactly this
 * rule with `.superRefine(checkGlobalFilterDateDefaultValue)` instead of
 * re-parsing through the spec schema or re-implementing it. One function per
 * refinement, no bundle. `GlobalFilterSchema` attaches this same binding, so
 * the export IS the check the schema runs — pinned in
 * `object-refinement-check-exports.test.ts`.
 */
export function checkGlobalFilterDateDefaultValue(
  filter: { type?: string; defaultValue?: unknown },
  ctx: z.RefinementCtx,
): void {
  if (filter.type !== 'date' || filter.defaultValue === undefined) return;

  const value = filter.defaultValue;
  if (
    typeof value === 'string' &&
    ((DATE_RANGE_PRESETS as readonly string[]).includes(value) ||
      isDateMacroPlaceholder(value) ||
      ISO_DATE_RE.test(value))
  ) {
    return;
  }

  ctx.addIssue({
    code: 'custom',
    path: ['defaultValue'],
    message:
      `${JSON.stringify(value)} is not a value a \`type: 'date'\` filter can resolve. ` +
      'Use one of three spellings: a preset name (' +
      DATE_RANGE_PRESETS.join(', ') +
      '); an ISO date such as `2026-01-15` or `2026-01-15T08:30:00Z`, meaning that ' +
      'day exactly; or a date-macro token such as `{today}` or `{30_days_ago}` ' +
      '(the full vocabulary is `DATE_MACRO_TOKENS` in `@objectstack/spec/data`). ' +
      "`custom` is not among them — it is a `dateRange.defaultRange` sentinel that " +
      'carries no bounds of its own.',
  });
}

/**
 * Dynamic options binding for global filters.
 * Allows dropdown options to be fetched from an object at runtime.
 */
export const GlobalFilterOptionsFromSchema = lazySchema(() => strictObject({
  surface: 'this dynamic filter option source',
  history: DASHBOARD_HISTORY,
  aliases: { objectName: 'object', from: 'object', source: 'object', value: 'valueField', label: 'labelField', text: 'labelField', where: 'filter', criteria: 'filter' },
}, {
  /** Source object name to fetch options from */
  object: z.string().describe('Source object name'),

  /** Field to use as option value */
  valueField: z.string().describe('Field to use as option value'),

  /** Field to use as option label */
  labelField: z.string().describe('Field to use as option label'),

  /** Optional filter to apply when fetching options */
  filter: FilterConditionSchema.optional().describe('Filter to apply to source object'),
}).describe('Dynamic filter options from object'));

/**
 * Global Filter Schema
 * Defines a single global filter control for the dashboard filter bar.
 */
export const GlobalFilterSchema = lazySchema(() => strictObject({
  surface: 'this global filter',
  history: DASHBOARD_HISTORY,
  aliases: { key: 'name', variable: 'name', fieldName: 'field', title: 'label', inputType: 'type', control: 'type', choices: 'options', values: 'options', source: 'optionsFrom', dataSource: 'optionsFrom', optionsSource: 'optionsFrom', default: 'defaultValue', widgets: 'targetWidgets', appliesTo: 'targetWidgets' },
  guidance: {
    // The binding runs the other way: a widget opts in/out via `filterBindings`.
    // `targetWidgets` exists, but only for `scope: 'widget'`.
    filterBindings: 'a widget declares its own binding — `filterBindings` lives on the WIDGET and maps this filter\'s `name` to one of that widget\'s fields (or `false` to opt out)',
  },
}, {
  /**
   * Stable filter name (framework#2501) — the dashboard-variable key under
   * which the filter's value is published (readable in widget expressions as
   * `page.<name>`) and the key widgets reference in `filterBindings`.
   * Defaults to `field`. On a dashboard that declares `dateRange`, the name
   * `"dateRange"` is reserved for that built-in date range: an entry keyed
   * `dateRange` (by this name, or by `field` when unnamed) is refused, because
   * it would replace the date range's control and binding. On a dashboard with
   * no `dateRange` the name is free and the entry is an ordinary filter.
   */
  name: z.string().optional().describe('Stable filter name (variable key); defaults to field. Refused as dateRange when the dashboard declares dateRange (the built-in date range\'s reserved name)').meta({ title: 'Name' }),

  /**
   * Field name to filter on — at the authoring layer it resolves against the
   * object behind each bound widget's dataset (`dataset.object`), not against
   * that dataset's declared `dimensions`; enforced by the lint rule
   * `dashboard-filter-field-unknown` (severity error).
   *
   * The sibling `object` key does not move this: it names the object a
   * translator's bundle entry is keyed by and is read for LABEL resolution
   * only. `dashboard-filter-field-unknown` (exported as
   * `DASHBOARD_FILTER_FIELD_UNKNOWN`) resolves against the widget's own
   * dataset — `validateWidgetBindings` seeds its base with
   * `const datasetObject = typeof dataset.object === 'string'` — and never
   * reads a filter-level `object`.
   *
   * `dimensions` is a separate namespace, the one `widgets[].dimensions[]`
   * selects from BY NAME (`widget-dimension-unknown`, also severity error).
   * That separation is a statement about the AUTHORABLE SURFACE only — it is
   * NOT a claim that an object field can never serve as a dimension. A
   * dataset query (`POST /analytics/dataset/query`, single and batch, and
   * the `query_dataset` tool) answers the dataset's declared members only and
   * refuses any other with `INVALID_FIELD` / 400. The cube door
   * (`POST /analytics/query`) is not a dataset: for an object no cube is
   * configured over it infers a cube from the members the request names, so
   * an own field of that object serves there as an ad-hoc dimension
   * (`ensureCube` in `@objectstack/service-analytics`). For authored
   * dashboards `widget-dimension-unknown` holds the line.
   */
  field: z.string().describe('Field name to filter on — at the authoring layer it resolves against the object behind each bound widget\'s dataset (`dataset.object`), not against that dataset\'s declared `dimensions`; enforced by the lint rule `dashboard-filter-field-unknown` (severity error)')
    .meta({ title: 'Field' }),

  /**
   * Source object for i18n label resolution (#7804): when set, this filter's
   * field label and option labels resolve through the SAME
   * `fields.<object>.<field>` translation-bundle convention lists/forms
   * already use, keyed by this object and `field` — zero new i18n
   * vocabulary, one resolver path. Optional and additive: a filter that
   * omits it renders its author-supplied `label` (or a raw fallback) exactly
   * as it always has; nothing that parses today stops parsing.
   *
   * Distinct from `optionsFrom.object` — that names the object DYNAMIC
   * OPTIONS are fetched from, which may differ (e.g. filtering `opportunity`
   * by `owner` with options sourced from `user`); this key names the object
   * `field` itself lives on, which is what a translator's bundle entry is
   * keyed by. `optionsFrom.object` already proves the schema is willing to
   * name an object here — this reuses that same primitive one level up.
   */
  object: z.string().optional().describe('Object whose `fields.<object>.<field>` translation-bundle entry resolves this filter\'s field label and option labels')
    .meta({ title: 'Object' }),

  /** Display label for the filter */
  label: I18nLabelSchema.optional().describe('Display label for the filter').meta({ title: 'Label' }),

  /** Filter input type */
  type: z.enum(['text', 'select', 'date', 'number', 'lookup']).optional().describe('Filter input type').meta({ title: 'Input Type' }),

  /** Static options for select/lookup filters */
  options: z.array(strictObject({
    surface: 'this filter option',
    history: DASHBOARD_HISTORY,
    aliases: { key: 'value', id: 'value', text: 'label', title: 'label', name: 'label' },
  }, {
    value: z.union([z.string(), z.number(), z.boolean()]).describe('Option value'),
    label: I18nLabelSchema,
  })).optional().describe('Static filter options').meta({ title: 'Options' }),

  /** Dynamic data binding for filter options */
  optionsFrom: GlobalFilterOptionsFromSchema.optional().describe('Dynamic filter options from object').meta({ title: 'Options From' }),

  /**
   * Default filter value. On a `type: 'date'` filter it is held to three
   * spellings by {@link checkGlobalFilterDateDefaultValue}: a preset name, an
   * ISO date, or a date-macro token.
   *
   * On any other filter, a string default is judged exactly as a value
   * inside a filter is (`FILTER_TOKEN_UNKNOWN`): a literal, or the
   * whole string one placeholder from three vocabularies, each resolved each
   * time the dashboard opens and shown resolved in the filter bar, editable:
   *
   * - a context token (`CONTEXT_TOKENS` in `@objectstack/spec/data`):
   *   `{current_user_id}` or `{current_org_id}` becomes the signed-in user's
   *   or the active organization's id, so an owner filter can default to
   *   "my records". `{record_id}` is not accepted, because a dashboard has
   *   no record in context;
   * - a date macro (`{today}`, `{30_days_ago}`), which becomes that ISO date;
   * - the period-key placeholder `{current_iso_week}` (`PERIOD_KEY_TOKENS`),
   *   which becomes the current ISO week's key (`2026-W47`, in the workspace
   *   time zone), for a text column keyed by ISO week. A literal key
   *   (`'2026-W47'`) stays a fixed default. A date filter refuses this
   *   placeholder, because a week key is not a date.
   *
   * `{record_id}` and an unknown or misspelt placeholder are refused by the
   * lint rule `filter-token-unknown` (severity error) at `os validate` /
   * `os build`; through the Studio, REST or MCP publish door the rule does
   * not run, and the widgets' query refuses the value instead with a 400:
   * `FILTER_TOKEN_UNKNOWN` for an unknown placeholder,
   * `FILTER_TOKEN_UNRESOLVED` for `{record_id}`.
   */
  defaultValue: z.union([z.string(), z.number(), z.boolean()]).optional().describe('Default filter value. On a date filter: a preset name, an ISO date or a date-macro token. On any other filter: a literal, or one placeholder resolved each time the dashboard opens and shown resolved, editable: a context token (`{current_user_id}`, `{current_org_id}`), a date macro (e.g. `{today}`), or `{current_iso_week}` (the current week key, e.g. `2026-W47`). `{record_id}` and unknown placeholders are refused by the lint rule `filter-token-unknown` at `os validate` / `os build`; through the Studio or MCP publish door the widgets\' query refuses them (400: `FILTER_TOKEN_UNKNOWN`, or `FILTER_TOKEN_UNRESOLVED` for `{record_id}`)').meta({ title: 'Default Value' }),

  /** Filter application scope */
  scope: z.enum(['dashboard', 'widget']).default('dashboard').describe('Filter application scope').meta({ title: 'Scope' }),

  /** Widget IDs to apply this filter to (when scope is widget) */
  targetWidgets: z.array(z.string()).optional().describe('Widget IDs to apply this filter to').meta({ title: 'Target Widgets' }),
})
  // #4614 — the date `defaultValue` vocabulary check. Attached by identifier,
  // not inlined: the export is the rule a `.shape` mirror re-attaches (#16489),
  // and it must be this binding, not a copy.
  .superRefine(checkGlobalFilterDateDefaultValue));

/**
 * A dashboard's `globalFilters` declares each filter key once (#29023). One
 * located issue per repeated key, at the SECOND declaration's `name` (or its
 * `field`, when that entry is keyed by `field`), naming the key and every
 * index. Before this, the dashboard save door saved two filters under one
 * name: the board drew one control, and its value filtered the other
 * definition's field, so a tile read a number the author never asked for.
 *
 * Attached to the array, not to the dashboard object, so the rule travels with
 * `DashboardSchema.shape.globalFilters` into any mirror that spreads the
 * shape. Predicate and message: `duplicate-global-filter-names.ts`
 * ({@link duplicateGlobalFilterNames}). Not exported: the schema is the door.
 */
function refuseDuplicateGlobalFilterNames(globalFilters: readonly unknown[], ctx: z.RefinementCtx): void {
  for (const duplicate of duplicateGlobalFilterNames(globalFilters)) {
    ctx.addIssue({ code: 'custom', path: [duplicate.indexes[1]!, duplicate.secondKey], message: duplicate.message });
  }
}

/**
 * A dashboard's `widgets` declares each widget id once. One located issue per
 * repeated id, at the SECOND declaration's `id`, naming the id and every index.
 * Before this, `id` was described as unique and only its snake_case shape was
 * checked: the dashboard save door saved and published two widgets under one
 * id, and every reader that names a widget by its id (`targetWidgets`, the
 * translation keys, the designer's selection) met two widgets behind one name.
 *
 * Refused at every strict parse; a body already installed or built is loaded
 * past it with one finding per hit, because the rule reports through
 * {@link reportAtRestToleratedRule} under its D3 entry's id, one of
 * `AT_REST_TOLERATED_RULES` (ruling record 7859140568).
 *
 * Attached to the array, not to the dashboard object, so the rule travels with
 * `DashboardSchema.shape.widgets` into any mirror that takes the slot by
 * reference, as {@link refuseDuplicateGlobalFilterNames} does. Predicate and
 * message: `duplicate-widget-ids.ts` ({@link duplicateWidgetIds}). Not
 * exported: the schema is the door.
 */
function refuseDuplicateWidgetIds(widgets: readonly unknown[], ctx: z.RefinementCtx): void {
  for (const duplicate of duplicateWidgetIds(widgets)) {
    reportAtRestToleratedRule(ctx, DASHBOARD_WIDGET_DUPLICATE_ID_RULE_ID, {
      path: [duplicate.indexes[1]!, 'id'],
      message: duplicate.message,
    });
  }
}

/**
 * A dashboard that declares the built-in `dateRange` declares a filter under
 * the reserved key `dateRange`, so a `globalFilters` entry keyed `dateRange`
 * (its `name`, else its `field`) is refused, located at that entry's key.
 * Before this, the pair parsed and the dashboard save door stored it: the
 * console and lint resolvers let the later definition win, so the board drew
 * the entry's control in place of the declared date range and every widget's
 * `filterBindings.dateRange` was filtered by the entry. On a dashboard with no
 * `dateRange` the key is free and the entry is an ordinary filter.
 *
 * Attached to the dashboard object, not to the `globalFilters` array, because
 * the verdict reads the sibling `dateRange`. Exported in the house shape of
 * {@link checkDashboardWidgetStageOrder}, a named `(value, ctx)` check chained
 * on with `.superRefine(…)`: a mirror that rebuilds the dashboard from
 * `DashboardSchema.shape` drops every object-level check, and gets this one
 * back only by importing it and chaining it (the console's
 * `DashboardComponentSchema` does). Predicate and message:
 * `duplicate-global-filter-names.ts` ({@link reservedDateRangeGlobalFilters}).
 */
export function checkDashboardReservedDateRangeGlobalFilters(
  dashboard: { dateRange?: unknown; globalFilters?: unknown },
  ctx: z.RefinementCtx,
): void {
  for (const entry of reservedDateRangeGlobalFilters(dashboard.dateRange, dashboard.globalFilters)) {
    ctx.addIssue({ code: 'custom', path: ['globalFilters', entry.index, entry.key], message: entry.message });
  }
}

/**
 * Dashboard Schema
 * Represents a page containing multiple visualizations.
 * 
 * @example Sales Executive Dashboard (ADR-0021: widgets bind a `dataset` and
 * select `dimensions`/`values` BY NAME — each metric/measure is defined once in
 * `defineDataset`, never inline on the widget)
 * {
 *   name: "sales_overview",
 *   label: "Sales Executive Overview",
 *   widgets: [
 *     {
 *       title: "Total Pipe",
 *       type: "metric",
 *       dataset: "opportunity_metrics",
 *       values: ["amount_sum"],
 *       layout: { x: 0, y: 0, w: 3, h: 2 }
 *     },
 *     {
 *       title: "Revenue by Region",
 *       type: "bar",
 *       dataset: "order_metrics",
 *       dimensions: ["region"],
 *       values: ["total_sum"],
 *       layout: { x: 3, y: 0, w: 6, h: 4 }
 *     }
 *   ]
 * }
 */
export const DashboardSchema = lazySchema(() => strictObject({
  surface: 'this dashboard',
  history: DASHBOARD_HISTORY,
  aliases: {
    title: 'label', displayName: 'label',
    charts: 'widgets', components: 'widgets', cards: 'widgets', tiles: 'widgets',
    filters: 'globalFilters', globalFilter: 'globalFilters',
    grid: 'columns', columnCount: 'columns',
    spacing: 'gap',
    refresh: 'refreshIntervalSeconds', autoRefresh: 'refreshIntervalSeconds', pollInterval: 'refreshIntervalSeconds',
    dateFilter: 'dateRange', timeRange: 'dateRange',
  },
  guidance: {
    // Widget layout is per-widget; a dashboard-level `layout` reads like a
    // template selector, which does not exist here.
    layout: 'a dashboard has no layout template — each widget carries its own `layout: { x, y, w, h }`, and a widget with none is auto-flowed into the grid',
    theme: 'dashboards do not carry a theme — presentation-only widget settings go under that widget\'s `options`',
  },
}, {
  /** Machine name */
  name: SnakeCaseIdentifierSchema.describe('Dashboard unique name'),
  
  /** Display label */
  label: I18nLabelSchema.describe('Dashboard label'),
  
  /** Description */
  description: I18nLabelSchema.optional().describe('Dashboard description'),

  /** Structured header configuration */
  header: DashboardHeaderSchema.optional().describe('Dashboard header configuration'),
  
  /**
   * Collection of widgets. Each widget's `id` is declared once per dashboard:
   * refused by {@link refuseDuplicateWidgetIds}.
   */
  widgets: z.array(DashboardWidgetSchema)
    .superRefine(refuseDuplicateWidgetIds)
    .describe('Widgets to display'),

  /**
   * Grid column count. Absent, the renderer infers it from the widgets: 12 when
   * any widget's layout reaches past column 4 (`x + w > 4`), otherwise 4.
   */
  columns: z.number().int().min(1).max(24).optional().describe('Number of grid columns. When absent, inferred from the widgets: 12 if any widget layout reaches past column 4 (x + w > 4), otherwise 4'),

  /** Space between widgets, in steps of 0.25rem (4 = 1rem) */
  gap: z.number().int().min(0).optional().describe('Space between widgets, in steps of 0.25rem (4 = 1rem)'),

  /**
   * Auto-refresh
   *
   * Renamed from `refreshInterval` (#15680, ruling B on #14478): the unit lived
   * only in the describe prose. The three rename-hint aliases beside it
   * (`refresh` / `autoRefresh` / `pollInterval`) are the measure of how many
   * spellings authors reach for, and not one of them names a unit either — so
   * every door into this key left the cadence ambiguous until the canonical
   * spelling carried it.
   */
  refreshIntervalSeconds: z.number().optional().describe('Auto-refresh interval in seconds'),

  /** Tombstone for the rename above (#15680, ruling B on #14478). */
  refreshInterval: retiredKey(
    '`dashboard.refreshInterval` was renamed to `refreshIntervalSeconds` in @objectstack/spec 17 '
    + '— the unit of a duration-shaped number lives in the key name, not only in the describe '
    + 'prose. Rename the key to `refreshIntervalSeconds`; the value (seconds) is unchanged. '
    + 'Run `os migrate meta --from 17` to list the mechanical edits for existing sources; `--write` applies the ones it can prove, and you apply the rest by hand.',
  ),

  /** Dashboard Date Range (Global time filter) */
  dateRange: strictObject({
    surface: 'this dashboard date range',
    history: DASHBOARD_HISTORY,
    aliases: { dateField: 'field', fieldName: 'field', preset: 'defaultRange', range: 'defaultRange', default: 'defaultRange', allowCustom: 'allowCustomRange', custom: 'allowCustomRange' },
  }, {
    field: z.string().optional().describe('Default date field name for time-based filtering'),
    defaultRange: z.enum(DATE_RANGE_DEFAULT_RANGES).default(DASHBOARD_DATE_RANGE_DEFAULT_RANGE).describe('Default date range preset'),
    allowCustomRange: z.boolean().default(true).describe('Allow users to pick a custom date range'),
  }).optional().describe('Global dashboard date range filter configuration'),

  /**
   * Global Filters. Each filter's key (its `name`, else its `field`) is
   * declared once per dashboard: the key is what the filter bar draws a
   * control under and what a widget's `filterBindings` names, so two entries
   * under one key are two definitions behind one control. Refused by
   * {@link refuseDuplicateGlobalFilterNames} (#29023). The built-in
   * `dateRange` is declared under the key `dateRange`, so an entry keyed
   * `dateRange` beside it is refused too, by the dashboard-level
   * {@link checkDashboardReservedDateRangeGlobalFilters} (#29213).
   */
  globalFilters: z.array(GlobalFilterSchema)
    .superRefine(refuseDuplicateGlobalFilterNames)
    .optional()
    .describe('Global filters that apply to all widgets in the dashboard. Each filter name (its field when it has no name) is declared once, and is not dateRange when the dashboard declares dateRange'),

  /**
   * [#22611] The audience gate — the platform's one capability key, with the
   * app / navigation-item / action shape and meaning: a list of capabilities,
   * all required (ruling 6095014058, letter A). Distinct from a widget's
   * `requiresObject` / `requiresService`, which gate one widget on what is
   * INSTALLED, never on who is asking. One describe with
   * `ListViewSchema.requiredPermissions` — see
   * {@link AUDIENCE_REQUIRED_PERMISSIONS_DESCRIPTION} for its clauses,
   * including why it says the gate is not enforced yet.
   */
  requiredPermissions: z.array(z.string()).optional().describe(AUDIENCE_REQUIRED_PERMISSIONS_DESCRIPTION),

  /**
   * ADR-0010 §3.7 — Package-level protection envelope. Package
   * authors declare lock policy here, in a code package's source;
   * the loader translates it into the private `_lock` envelope at
   * registration time and strips this block. The metadata API's
   * save door does not translate it and refuses it (`400
   * VALIDATION_ERROR`), so that door never stores it. See
   * `shared/protection.zod.ts`.
   */
  protection: ProtectionSchema.optional().describe(
    'Package author protection block — lock policy for this dashboard.',
  ),

  // ADR-0010 — runtime protection envelope (internal — set by loader).
  ...MetadataProtectionFields,
  // ADR-0146 D2 — the override declaration (authored; travels with the item).
  ...OverrideDeclarationFields,

}).superRefine(checkDashboardReservedDateRangeGlobalFilters));

export type Dashboard = z.input<typeof DashboardSchema>;
/** Post-parse shape of {@link Dashboard} — defaults applied, transforms run (ADR-0122). */
export type DashboardParsed = z.infer<typeof DashboardSchema>;
export type DashboardWidget = z.input<typeof DashboardWidgetSchema>;
/** Post-parse shape of {@link DashboardWidget} — defaults applied, transforms run (ADR-0122). */
export type DashboardWidgetParsed = z.infer<typeof DashboardWidgetSchema>;
export type DashboardWidgetOptions = z.input<typeof DashboardWidgetOptionsSchema>;
export type DashboardWidgetChartConfig = z.input<typeof DashboardWidgetChartConfigSchema>;
export type DashboardWidgetChartConfigParsed = z.infer<typeof DashboardWidgetChartConfigSchema>;
export type DashboardHeader = z.input<typeof DashboardHeaderSchema>;
/** Post-parse shape of {@link DashboardHeader} — defaults applied, transforms run (ADR-0122). */
export type DashboardHeaderParsed = z.infer<typeof DashboardHeaderSchema>;
export type DashboardHeaderAction = z.input<typeof DashboardHeaderActionSchema>;
export type WidgetColorVariant = z.input<typeof WidgetColorVariantSchema>;
export type WidgetActionType = z.input<typeof WidgetActionTypeSchema>;
export type GlobalFilter = z.input<typeof GlobalFilterSchema>;
/** Post-parse shape of {@link GlobalFilter} — defaults applied, transforms run (ADR-0122). */
export type GlobalFilterParsed = z.infer<typeof GlobalFilterSchema>;
export type GlobalFilterOptionsFrom = z.input<typeof GlobalFilterOptionsFromSchema>;

/**
 * Dashboard Factory Helper
 */
export const Dashboard = {
  create: (config: z.input<typeof DashboardSchema>): Dashboard => DashboardSchema.parse(config),
} as const;
