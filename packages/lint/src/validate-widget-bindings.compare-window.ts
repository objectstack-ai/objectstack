// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34308] `dashboard-compare-date-key-undeclared` — the save and publish twin
 * of the dataset query door's refusal of an undeclared comparison-window date
 * key (`dataset-declared-members.ts` in `@objectstack/service-analytics`,
 * #34198). Called from `validateWidgetBindings` once per widget whose dataset
 * resolves; this module holds the judgement only.
 *
 * ## What the renderer sends
 *
 * A widget with `compareTo` moves every closed date window its resolved
 * filter states into `timeDimensions`, each under the filtered field's name
 * (`extractDateWindows` in `@object-ui/plugin-dashboard`'s `DatasetWidget`),
 * whatever `compareTo.dimension` says once the comparison runs. A named
 * `compareTo.dimension` runs it only when the filter can date that key: the
 * bound date range is on it, or the widget's own filter carries a date under
 * it (`filterDatesField`); otherwise no window is lowered and nothing is
 * judged. Two sources put a window there:
 *
 *  - the dashboard date range (`dateRange.field`, default `created_at`, or the
 *    widget's `filterBindings.dateRange` re-target), merged into every widget
 *    it is bound to. The reader can pick a window at any time, so it is judged
 *    whatever `defaultRange` says;
 *  - the widget's own `filter`: an entry at a conjunctive position (the top
 *    level or an `$and` member) whose value is exactly `{ $gte, $lte }`, both
 *    bounds an ISO date or a date macro (`{current_quarter_start}`), which the
 *    renderer resolves to an ISO date before it looks.
 *
 * The dataset door answers only declared dimensions. A key that can be a
 * dimension name (`SnakeCaseIdentifierSchema`) must BE a declared dimension's
 * name: the renderer never renames it. A key that cannot (a related record's
 * `account.founded_at`) is sent under the one declared `type: 'date'`
 * dimension whose `field` is that key (`mapCompareWindowKeys`,
 * objectstack#34350), so it is refused when there is none, two or more, or
 * the declared name is another window's.
 *
 * ## The remedy
 *
 * One remedy per kind of key, the door's own (`compareWindowRemedy`): declare
 * a date dimension named after the key, or, for a key no dimension can be
 * named, declare one date dimension over that field under any name. Pointing
 * `compareTo.dimension` at a declared dimension is NOT a remedy and is never
 * offered: the renderer still lowers the window on the undeclared key.
 *
 * ## Not judged here
 *
 *  - A widget the renderer runs no comparison for: no `compareTo`, or a chart
 *    of a family that ignores it (`chartTypeIgnoresCompareTo` in
 *    `@object-ui/core`: pie, donut, funnel, scatter, with `pyramid` drawn as a
 *    funnel and `bubble` as a scatter). Such a type with no `dimensions` is
 *    drawn as a one-number tile, which does compare, so it is judged.
 *  - A `globalFilters` entry: correction 6909957142 on #34308 scopes the gate
 *    to the date range and the widget's own windows.
 *  - Whether the declared dimension says `type: 'date'`: the door judges the
 *    name only, and this gate mirrors the door.
 */

import { isDateMacroToken, DATE_MACRO_WRAPPED_RE } from '@objectstack/spec/data';
import { SnakeCaseIdentifierSchema } from '@objectstack/spec/shared';

/** [#34308] A compare widget's date window lands on a key its dataset does not declare. */
export const DASHBOARD_COMPARE_DATE_KEY_UNDECLARED = 'dashboard-compare-date-key-undeclared';

type AnyRec = Record<string, unknown>;

/** Chart families that ignore `compareTo`, and the widget types drawn as one. */
const COMPARE_IGNORING_WIDGET_TYPES: ReadonlySet<string> = new Set([
  'pie', 'donut', 'funnel', 'pyramid', 'scatter', 'bubble',
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(?:[T ][\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** One date window a compare widget lowers, and where the author wrote it. */
export interface CompareWindowKey {
  key: string;
  /** Config path of the key's source. */
  path: string;
  /** `dateRange` = the dashboard date range; `filter` = the widget's own filter. */
  source: 'dateRange' | 'filter';
}

/** One undeclared window key, with the sentences its finding carries. */
export interface CompareWindowVerdict {
  path: string;
  message: string;
  hint: string;
}

function isRec(v: unknown): v is AnyRec {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Whether `key` can be a declared dimension's name (the dataset schema's grammar). */
function canBeDimensionName(key: string): boolean {
  return SnakeCaseIdentifierSchema.safeParse(key).success;
}

/** An ISO date, or a date macro the renderer resolves to one. */
function isDateBound(v: unknown): boolean {
  if (typeof v !== 'string') return false;
  if (ISO_DATE_RE.test(v)) return true;
  const m = DATE_MACRO_WRAPPED_RE.exec(v);
  return !!m && isDateMacroToken(m[1]);
}

/** Exactly `{ $gte, $lte }`, two date bounds: a window the renderer lowers. */
function isClosedWindow(v: unknown): boolean {
  if (!isRec(v)) return false;
  const keys = Object.keys(v);
  return keys.length === 2 && keys.includes('$gte') && keys.includes('$lte')
    && isDateBound(v.$gte) && isDateBound(v.$lte);
}

/**
 * Whether the renderer runs a comparison for this widget at all. Mirrors
 * `DatasetWidget`: a metric-family type, or no `dimensions`, is a tile; a
 * tile and a table compare; a chart compares unless its family ignores it.
 */
export function widgetRunsComparison(widget: AnyRec): boolean {
  if (!isRec(widget.compareTo)) return false;
  const type = typeof widget.type === 'string' ? widget.type : 'metric';
  if (!COMPARE_IGNORING_WIDGET_TYPES.has(type)) return true;
  const dimensions = Array.isArray(widget.dimensions) ? widget.dimensions.filter(Boolean) : [];
  return dimensions.length === 0;
}

/**
 * The date windows a compare widget lowers, in the order this gate reports
 * them: the dashboard date range first, then the widget's own windows.
 */
export function compareWindowKeys(
  widget: AnyRec,
  widgetPath: string,
  dateRange: { field: string; path: string } | undefined,
): CompareWindowKey[] {
  const out: CompareWindowKey[] = [];
  const seen = new Set<string>();
  if (dateRange) {
    out.push({ key: dateRange.field, path: dateRange.path, source: 'dateRange' });
    seen.add(dateRange.field);
  }
  const walk = (node: unknown, path: string): void => {
    if (!isRec(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (key === '$and' && Array.isArray(value)) {
        value.forEach((member, k) => walk(member, `${path}.$and[${k}]`));
        continue;
      }
      if (key.startsWith('$') || !isClosedWindow(value) || seen.has(key)) continue;
      seen.add(key);
      out.push({ key, path: `${path}.${key}`, source: 'filter' });
    }
  };
  walk(widget.filter, `${widgetPath}.filter`);
  return out;
}

interface DeclaredDimension {
  name: string;
  field?: string;
  type?: string;
}

function declaredDimensions(dataset: AnyRec): DeclaredDimension[] {
  const dims = Array.isArray(dataset.dimensions) ? dataset.dimensions : [];
  return dims.flatMap((d) => {
    if (!isRec(d) || typeof d.name !== 'string') return [];
    return [{
      name: d.name,
      ...(typeof d.field === 'string' ? { field: d.field } : {}),
      ...(typeof d.type === 'string' ? { type: d.type } : {}),
    }];
  });
}

/**
 * The keys the renderer sends under a declared name (`mapCompareWindowKeys`
 * in `DatasetWidget`, objectstack#34350): a key no dimension can be named,
 * with exactly one declared date dimension over it, whose name no other key
 * uses and no other key maps to.
 */
function mappedKeys(keys: readonly string[], declared: readonly DeclaredDimension[]): Map<string, string> {
  const candidate = new Map<string, string>();
  for (const key of keys) {
    if (canBeDimensionName(key) || candidate.has(key)) continue;
    const over = declared.filter((d) => d.type === 'date' && d.field === key);
    if (over.length === 1) candidate.set(key, over[0].name);
  }
  const targets = [...candidate.values()];
  const mapped = new Map<string, string>();
  for (const [key, name] of candidate) {
    if (keys.includes(name) || targets.filter((t) => t === name).length > 1) continue;
    mapped.set(key, name);
  }
  return mapped;
}

/**
 * The remedy for a key no dimension can be named: exactly one declared date
 * dimension over it, under a name no other window uses.
 */
function unnameableHint(key: string, datasetName: string, over: number): string {
  const lead = `"${key}" cannot be a dimension name (a dimension name has no dot), so the widget sends this window `
    + `under the one date dimension declared over it.`;
  if (over > 1) {
    return `${lead} Dataset "${datasetName}" declares ${over} date dimensions over "${key}": keep exactly one.`;
  }
  if (over === 1) {
    return `${lead} Its name is another window's key or another window's declared name: rename it to a snake_case `
      + `name no other window uses.`;
  }
  return `${lead} Declare one on dataset "${datasetName}" under any snake_case name: `
    + `\`{ name: 'NAME', field: '${key}', type: 'date' }\`, with its relationship in the dataset's \`include\`.`;
}

/**
 * Whether `filter` states any date condition under `key`: an ISO date or a
 * date macro anywhere under it, in any position (`$or` / `$not` included).
 * The renderer's `filterDatesField`, read before the macros resolve.
 */
function filterDatesKey(filter: unknown, key: string): boolean {
  const datesValue = (v: unknown): boolean => {
    if (typeof v === 'string') return isDateBound(v);
    if (Array.isArray(v)) return v.some(datesValue);
    if (isRec(v)) return Object.values(v).some(datesValue);
    return false;
  };
  const walk = (node: unknown): boolean => {
    if (Array.isArray(node)) return node.some(walk);
    if (!isRec(node)) return false;
    return Object.entries(node).some(([k, v]) => (k.startsWith('$') ? walk(v) : k === key && datesValue(v)));
  };
  return walk(filter);
}

/**
 * Judge one compare widget's window keys against its dataset. One verdict
 * per undeclared key, empty when the renderer would run no comparison or
 * every key is answered.
 */
export function judgeCompareWindowKeys(
  widget: AnyRec,
  widgetPath: string,
  dataset: AnyRec,
  datasetName: string,
  dateRange: { field: string; path: string } | undefined,
): CompareWindowVerdict[] {
  if (!widgetRunsComparison(widget)) return [];
  const windows = compareWindowKeys(widget, widgetPath, dateRange);
  if (windows.length === 0) return [];
  const declared = declaredDimensions(dataset);
  const names = new Set(declared.map((d) => d.name));
  const mapped = mappedKeys(windows.map((w) => w.key), declared);
  // A named `compareTo.dimension` runs a comparison only when the filter can
  // date that key (`filterDatesField` in `DatasetWidget`): the bound date
  // range is on it, or the widget's own filter dates it. Otherwise the
  // renderer sends no `compareTo` and lowers no window, so nothing is refused.
  const dimension = isRec(widget.compareTo) && typeof widget.compareTo.dimension === 'string'
    ? widget.compareTo.dimension
    : undefined;
  if (dimension !== undefined) {
    const comparedKey = [...mapped].find(([, name]) => name === dimension)?.[0] ?? dimension;
    if (dateRange?.field !== comparedKey && !filterDatesKey(widget.filter, comparedKey)) return [];
  }
  const verdicts: CompareWindowVerdict[] = [];
  for (const w of windows) {
    if (canBeDimensionName(w.key) ? names.has(w.key) : mapped.has(w.key)) continue;
    const origin = w.source === 'dateRange'
      ? `the dashboard date range's field "${w.key}"`
      : `the date window on "${w.key}" in its own filter`;
    const message =
      `has \`compareTo\`, so ${origin} is sent to dataset "${datasetName}" as a time dimension, `
      + `and "${datasetName}" declares no dimension it can be sent under: the comparison query is refused.`;
    const hint = canBeDimensionName(w.key)
      ? `Declare a date dimension named "${w.key}" on dataset "${datasetName}": `
        + `\`{ name: '${w.key}', field: '${w.key}', type: 'date' }\`.`
      : unnameableHint(w.key, datasetName, declared.filter((d) => d.type === 'date' && d.field === w.key).length);
    verdicts.push({ path: w.path, message, hint });
  }
  return verdicts;
}
