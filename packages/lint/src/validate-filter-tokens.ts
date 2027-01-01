// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import {
  classifyFilterToken,
  CONTEXT_TOKENS,
  isRecordContextToken,
  type RecordContextToken,
} from '@objectstack/spec/data';

import { scanForFilters, walkAuthoredFilters, type AuthoredFilter, type FilterSurface } from './filter-walk.js';
import { recordsOf } from './object-graph.js';
import { walkPageComponents } from './page-walk.js';
import { subjectCollection } from './subject-reads.js';

/**
 * Build-time filter-placeholder diagnostics (issue #3574).
 *
 * Filter values travel as JSON, so a user-scoped or time-scoped slice cannot
 * call code inline — it writes a placeholder that the client resolves just
 * before querying:
 *
 *     { owner_id: '{current_user_id}', created_at: { $gte: '{week_start}' } }
 *
 * Three vocabularies resolve inside a filter value: context tokens
 * (`{current_user_id}`, `{current_org_id}` — see `context-tokens.zod.ts`),
 * date macros (`{today}`, `{30_days_ago}` — see `date-macros.zod.ts`) and
 * period keys (`{current_iso_week}`, `PERIOD_KEY_TOKENS` in the same file).
 * Every one of them is known to `classifyFilterToken`, which is all this rule
 * asks. Anything else does not resolve: the data engine refuses a query that carries
 * it (`FILTER_TOKEN_UNKNOWN`, 400 — `UnknownFilterTokenError` in
 * `@objectstack/core`'s `filter-tokens.ts`), so the surface never shows the
 * data the filter meant.
 *
 * ## Why this is an error, not a warning
 *
 * The rule is older than that refusal. When issue #3574 was filed, the runtime
 * substituted no placeholder: the value reached the data engine verbatim and
 * matched no row. A metric widget filtered on an unresolved `{current_user}`
 * rendered `0`, which looks exactly like a metric that is legitimately zero —
 * no console error, no server log, nothing for a human reviewer to notice.
 * Issue #3574 found a dashboard that had been broken this way since the day it
 * was written. The runtime now refuses the query instead, so the failure is no
 * longer silent, but it still shows only when someone opens the surface.
 *
 * Neither form reaches an AI author. An AI read the old `0` as a correct answer
 * and built on it — it has no instinct that the number looks wrong. Its
 * correction loop is "author → validate → fix", so a diagnostic only reaches it
 * if the diagnostic can fail the build. A server log line, or a refusal that
 * arrives when a surface is opened after the build passed, is invisible to it.
 * Hence: authoring-time error.
 *
 * The near-miss spellings this catches are not hypothetical. Each is a correct
 * spelling *somewhere else* in the platform, which is precisely why authors
 * reach for them:
 *
 * - `{current_user}` — `current_user.id` is the RLS expression root
 * - `{user_id}` — `{user_id}` is valid `titleFormat` field interpolation
 * - `{current_organization_id}` — `organization_id` is the real column name
 *
 * `CONTEXT_TOKEN_SUGGESTIONS` maps each to what the author meant, so the
 * diagnostic names the fix instead of only reporting the symptom.
 *
 * ## Scope — filter subtrees only
 *
 * Finding those subtrees is `filter-walk.ts`'s job since #5330 gave the same
 * traversal a second consumer; this file owns only the judgement on the strings
 * inside them. The shared walk descends into `filter` / `filters` /
 * `runtimeFilter` and deliberately does NOT check navigation `recordId` /
 * `params`, which resolve an additional vocabulary — `AppContextSelector` ids
 * such as `{active_package}` — that is meaningless in a filter because filters
 * are not evaluated with the sidebar's selector state. Restricting the walk
 * keeps that legitimate usage out of the rule and holds false positives at
 * zero. The seven surfaces below stay THIS rule's declaration, not the walk's:
 * a shared surface list would let another rule's widening land here silently.
 *
 * Only whole-string placeholders are considered (`'{token}'` / `'${token}'`,
 * anchored). A value that merely contains braces is left alone.
 *
 * ## `{record_id}` — valid on a record page, refused by name everywhere else
 *
 * The record-context token (`RECORD_CONTEXT_TOKENS`) is the id of the record a
 * `type: 'record'` page is showing. Only that page's renderer can resolve it,
 * so the verdict depends on the SURFACE: accepted in any filter on a record
 * page, and refused on every other surface this rule walks (list views and the
 * rest of an object definition, dashboard widgets, reports, datasets, apps, and
 * `home` / `app` / `utility` / `list` pages). The refusal says why, "no record
 * in context on this surface". The unknown-token message would send the author
 * hunting for a spelling mistake that is not there.
 *
 * Which pages are record pages is read from the page's own `type`, and this
 * rule runs on the PARSED stack (`input: 'parsed'` in `authoring-rules.ts`),
 * where `PageSchema` has already applied its `'record'` default. That is why
 * the `pages` collection is walked page by page here, through the walk's
 * exported single-item entry {@link scanForFilters}, rather than through
 * {@link walkAuthoredFilters}: the walk reports a filter's value, path and
 * label, and deliberately holds no judgement about the item it came from.
 * The page loop spells the path and label exactly as the walk does, and a test
 * holds the two equal.
 *
 * ## `${event.NAME}` — valid in an object chart's `drillDown.filter` only
 *
 * A click on a chart segment fills these itself, before any query is sent
 * (`computeDrillFilter` in `ui/packages/core/src/utils/drill-down.ts`), so the
 * engine never sees them. The position is one: `properties.drillDown.filter` of
 * an `object-chart` component on a page ({@link chartDrillFilterPaths}). The
 * spelling is one too, the whole string `${event.NAME}` with a name of
 * {@link CHART_CLICK_NAMES}: `{event.category}` is not filled, and a pivot's
 * names (`rowKey`, `colKey`) are on no chart click. Every other filter refuses
 * all of them, the chart's own `filter` included.
 */

/**
 * Diagnostic rule id: a filter placeholder this surface cannot resolve.
 *
 * Two causes share it: a placeholder outside every vocabulary (`{current_user}`,
 * `{TODAY()}`), and the record-context token `{record_id}` on a surface with
 * no record in context. The message and hint say which, so the finding stays
 * actionable. A consumer keyed on the id acts the same either way: this
 * filter cannot run where it is written.
 */
export const FILTER_TOKEN_UNKNOWN = 'filter-token-unknown';

export type FilterTokenSeverity = 'error' | 'warning';

export interface FilterTokenFinding {
  /** Always `error` today — the data engine refuses a query carrying an unresolvable placeholder. */
  severity: FilterTokenSeverity;
  /** Diagnostic rule id. */
  rule: string;
  /** Human-readable location, e.g. `dashboard "sales" · widget "my_deals"`. */
  where: string;
  /** Config path, e.g. `dashboards[0].widgets[2].filter.owner_id`. */
  path: string;
  /** What is wrong. */
  message: string;
  /** How to fix it. */
  hint: string;
}

type AnyRec = Record<string, unknown>;

const KNOWN_LIST = CONTEXT_TOKENS.join('}, {');

/** A walked collection, plus how a `{record_id}` refusal names it. */
interface TokenFilterSurface extends FilterSurface {
  readonly noun: string;
}

/**
 * The presentation collections this rule has scanned since #3574. Declared
 * here, handed to the shared walk — see the scope note above for why it is not
 * a constant in `filter-walk.ts`.
 */
const TOKEN_FILTER_SURFACES: readonly TokenFilterSurface[] = [
  { key: 'dashboards', kind: 'dashboard', noun: 'a dashboard' },
  { key: 'objects', kind: 'object', noun: 'an object definition (its list views and field filters)' },
  { key: 'views', kind: 'view', noun: 'a view' },
  { key: 'reports', kind: 'report', noun: 'a report' },
  { key: 'datasets', kind: 'dataset', noun: 'a dataset' },
  // Judged page by page — see `pageRecordScope`.
  { key: 'pages', kind: 'page', noun: 'a page' },
  { key: 'apps', kind: 'app', noun: 'an app' },
];

/**
 * Whether the filters being judged have a record in context, and, when they
 * do not, how to name the surface in the refusal.
 */
interface RecordScope {
  readonly recordInContext: boolean;
  /** e.g. `a dashboard`, `a page of type "list"`. Unused when a record is in context. */
  readonly surface: string;
  /** Whether the filter is an object chart's `drillDown.filter`, which a click fills. */
  readonly chartClick?: boolean;
}

/**
 * What a click on a chart segment carries, by the names `ChartDrillDownSchema.filter`
 * documents. Not every click carries every one: a funnel stage names no series.
 */
const CHART_CLICK_NAMES = ['category', 'categoryLabel', 'series', 'seriesLabel', 'value'] as const;

const CHART_CLICK_VALUES: ReadonlySet<string> = new Set(CHART_CLICK_NAMES.map((name) => `\${event.${name}}`));

const CHART_CLICK_LIST = [...CHART_CLICK_VALUES].join(', ');

/** The spelling the drill fills: with a name no click carries, it compares with nothing. */
const CLICK_VALUE_RE = /^\$\{event\.[a-zA-Z0-9_]+\}$/;

/**
 * The config paths of a page's object-chart drill filters, where a click's own
 * values resolve. Paths, not the filter objects: one object written in two
 * places is two positions, and only one of them may be a drill filter.
 */
function chartDrillFilterPaths(page: AnyRec, pagePath: string): ReadonlySet<string> {
  return new Set(
    walkPageComponents(page, pagePath)
      .filter(({ component }) => component.type === 'object-chart')
      .map(({ path }) => `${path}.properties.drillDown.filter`),
  );
}

/** `PageSchema.type`'s default: a record page. */
const PAGE_TYPE_DEFAULT = 'record';

/**
 * The record scope of one page: a record is in context on a `type: 'record'`
 * page and on no other.
 *
 * On the parsed stack this rule is registered for, `type` is always present.
 * An absent `type` is the same page, before `PageSchema`'s `'record'` default
 * was applied, so it is judged as that default. That is the schema's declared
 * default, not a tolerated spelling; a test holds it equal to the schema.
 */
function pageRecordScope(page: AnyRec): RecordScope {
  const type = page.type === undefined ? PAGE_TYPE_DEFAULT : page.type;
  return type === PAGE_TYPE_DEFAULT
    ? { recordInContext: true, surface: 'a record page' }
    : { recordInContext: false, surface: `a page of type ${JSON.stringify(type)}` };
}

/** Same `where` label as the shared walk: the item's `name`, else `id`, else `#i`. */
function itemLabel(item: AnyRec, i: number): string {
  const v = item.name ?? item.id;
  return typeof v === 'string' && v.length > 0 ? v : `#${i}`;
}

function recordContextFinding(
  node: string,
  token: RecordContextToken,
  path: string,
  where: string,
  scope: RecordScope,
): FilterTokenFinding {
  return {
    severity: 'error',
    rule: FILTER_TOKEN_UNKNOWN,
    where,
    path,
    message:
      `Filter value "${node}" stands for the record in context, and there is no record ` +
      `in context on this surface (${scope.surface}). {${token}} resolves only in a filter ` +
      `on a component of a \`type: 'record'\` page, where the renderer knows which record ` +
      `is in view. Anywhere else the server refuses the query rather than counting every ` +
      `record or none.`,
    hint:
      `Move this filter onto a component of a record page (\`type: 'record'\`), or filter on ` +
      `a concrete id. To scope to the signed-in user instead, use {current_user_id}.`,
  };
}

/**
 * Classify every string inside an already-identified filter subtree.
 *
 * Walks arrays and plain objects uniformly, which is what makes this work
 * across the platform's two filter shapes: the MongoDB-style object a
 * dashboard widget carries (`{ owner_id: '{current_user_id}' }`) and the
 * condition/triple arrays a list view carries
 * (`[{ field, operator, value }]` / `[['owner','=','…']]`). The bug this rule
 * exists for was caused by a resolver that handled only one of those shapes.
 */
function walkFilterValues(
  node: unknown,
  path: string,
  where: string,
  scope: RecordScope,
  out: FilterTokenFinding[],
  seen: Set<unknown>,
): void {
  if (node === null || node === undefined) return;

  if (typeof node === 'string') {
    if (scope.chartClick && CHART_CLICK_VALUES.has(node)) return;
    const cls = classifyFilterToken(node);
    if (cls?.kind === 'record-context' && !scope.recordInContext) {
      out.push(recordContextFinding(node, cls.token, path, where, scope));
    } else if (cls?.kind === 'unknown') {
      const suggestion = cls.suggestion;
      out.push({
        severity: 'error',
        rule: FILTER_TOKEN_UNKNOWN,
        where,
        path,
        message: scope.chartClick && CLICK_VALUE_RE.test(node)
          ? `Filter value "${node}" names nothing a chart click carries, so the condition has ` +
            `nothing to compare with and the drilled list is not the one the filter meant.`
          : `Filter value "${node}" is not a resolvable placeholder. The data engine refuses a ` +
            `query that carries it (\`FILTER_TOKEN_UNKNOWN\`, 400), so the surface never shows ` +
            `the data the filter meant.`,
        hint: suggestion && isRecordContextToken(suggestion)
          ? `Did you mean "{${suggestion}}"? It resolves only in a filter on a component of a ` +
            `\`type: 'record'\` page, to the id of the record in view.`
          : suggestion
          ? `Did you mean "{${suggestion}}"? Context tokens are {${KNOWN_LIST}}; ` +
            `time-based values use date macros such as {today}, or the week key {current_iso_week}.`
          : scope.chartClick
          ? `Write the clicked value as one of ${CHART_CLICK_LIST}, or use a context token or a date macro.`
          // [#22161] One remedy line; the three vocabularies in full, and why a
          // literal shaped like a placeholder cannot be filtered on, are
          // `os explain filter-token-unknown`.
          : `Use a context token ({${KNOWN_LIST}}), a date macro such as {today} or the week ` +
            `key {current_iso_week}; a literal value that looks like a placeholder must be renamed.`,
      });
    }
    return;
  }

  if (typeof node !== 'object') return;
  // Metadata graphs can be cyclic once normalized; guard the walk.
  if (seen.has(node)) return;
  seen.add(node);

  if (Array.isArray(node)) {
    node.forEach((v, i) => walkFilterValues(v, `${path}[${i}]`, where, scope, out, seen));
    return;
  }

  for (const [k, v] of Object.entries(node as AnyRec)) {
    walkFilterValues(v, `${path}.${k}`, where, scope, out, seen);
  }
}

/** `GlobalFilterSchema.type` whose `defaultValue` the schema already judges at parse (#4614). */
const SCHEMA_JUDGED_DEFAULT_TYPE = 'date';

/**
 * [#35396] A dashboard's `globalFilters[].defaultValue`. It is not a filter
 * condition, so the shared walk ({@link walkAuthoredFilters}) never hands it to
 * a visitor: `globalFilters` is not a filter key, and its entries are filter
 * declarations. Yet a text filter's string default seeds the filter variable
 * and reaches the widgets' query as a filter value, where a placeholder is
 * resolved: `{current_iso_week}` becomes the current week key each time the
 * dashboard opens (`GlobalFilterSchema.defaultValue`), and a misspelt one is
 * refused at query time with `FILTER_TOKEN_UNKNOWN`, 400.
 *
 * So each string default is classified here exactly as a value inside a filter
 * is, with the same code and hint. A `type: 'date'` default is left to the
 * schema's own vocabulary check, so it is never reported twice. A literal
 * with no braces, a number and a boolean are untouched.
 */
function judgeGlobalFilterDefaults(
  stack: Record<string, unknown>,
  key: string,
  scope: RecordScope,
  out: FilterTokenFinding[],
): void {
  recordsOf(subjectCollection(stack, key)).forEach((dashboard, i) => {
    const filters = Array.isArray(dashboard.globalFilters) ? (dashboard.globalFilters as unknown[]) : [];
    filters.forEach((entry, j) => {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return;
      const filter = entry as AnyRec;
      if (filter.type === SCHEMA_JUDGED_DEFAULT_TYPE || typeof filter.defaultValue !== 'string') return;
      const name = filter.name ?? filter.field;
      const filterLabel = typeof name === 'string' && name.length > 0 ? name : `#${j}`;
      walkFilterValues(
        filter.defaultValue,
        `${key}[${i}].globalFilters[${j}].defaultValue`,
        `dashboard "${itemLabel(dashboard, i)}" · global filter "${filterLabel}"`,
        scope,
        out,
        new Set(),
      );
    });
  });
}

/**
 * Validate filter placeholders across a schema-parsed stack.
 *
 * Pure `(stack) => Finding[]`; no I/O. Covers dashboards (widget filters,
 * filter-keyed subtrees beside them, and each global filter's string
 * `defaultValue` — {@link judgeGlobalFilterDefaults}), objects (list views),
 * top-level view containers, reports, datasets, and pages.
 */
export function validateFilterTokens(stack: Record<string, unknown> | undefined | null): FilterTokenFinding[] {
  if (!stack || typeof stack !== 'object') return [];
  const out: FilterTokenFinding[] = [];

  const judge = (scope: RecordScope) => ({ value, path, where }: AuthoredFilter): void => {
    walkFilterValues(value, path, where, scope, out, new Set());
  };

  // One surface at a time, in the declared order, so findings keep the order
  // one call over the whole list produced.
  for (const surface of TOKEN_FILTER_SURFACES) {
    if (surface.kind === 'page') {
      recordsOf(subjectCollection(stack, surface.key)).forEach((page, i) => {
        const pagePath = `${surface.key}[${i}]`;
        const scope = pageRecordScope(page);
        const drillFilters = chartDrillFilterPaths(page, pagePath);
        scanForFilters(page, pagePath, `${surface.kind} "${itemLabel(page, i)}"`, (filter) => {
          judge(drillFilters.has(filter.path) ? { ...scope, chartClick: true } : scope)(filter);
        });
      });
      continue;
    }
    const scope: RecordScope = { recordInContext: false, surface: surface.noun };
    walkAuthoredFilters(stack, [surface], judge(scope));
    if (surface.kind === 'dashboard') judgeGlobalFilterDefaults(stack, surface.key, scope, out);
  }

  return out;
}
