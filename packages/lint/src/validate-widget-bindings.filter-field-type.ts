// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `dashboard-filter-field-unknown`, its number and text halves: a
 * `globalFilters` entry of `type: 'number'` or `type: 'text'` whose EFFECTIVE
 * field (the filter's `field`, or a widget's `filterBindings` re-target)
 * resolves to a column of a declared type the filter cannot compare. Called
 * from `validateWidgetBindings` once per bound widget and filter whose field
 * resolves; this module holds the judgement only. The date half (the built-in
 * `dateRange` and `type: 'date'`) is judged in that function itself.
 *
 * ## What the renderer sends
 *
 * The filter bar lowers each value by the filter's declared type (objectui
 * `buildFilterCondition`):
 *
 *  - `number` sends `{ <field>: <number> }`, an equality with the number
 *    typed (the bar's input reads it with `Number(v)`);
 *  - `text` sends `{ <field>: { $contains: <text> } }`.
 *
 * ## What the engine answers, measured on a field of every class
 *
 *  - A `text` filter over a field whose declared type can never store a
 *    string (numeric, boolean, date, datetime, time, structured JSON) is
 *    refused by the engine's text-operator door with `INVALID_FILTER` 400, so
 *    the widget fails to load whenever the filter holds a value. The judgement
 *    here is that door's own, read through `filterOperatorFieldTypeFit`, so the
 *    two cannot disagree: a text filter over a text, option, reference,
 *    autonumber or file field passes.
 *  - A `number` filter over a non-numeric field never compares numbers. Over
 *    a text or option field the engine compares the number as text, so `5`
 *    matches the stored `"5"` and never `"5.0"` or `"05"`; over a boolean field
 *    the query is refused with `INVALID_FILTER` 400; over a date, time,
 *    reference, autonumber or JSON field the number reaches the driver as it
 *    is, a value that field does not hold. The numeric classes are the spec's
 *    (`numberComparandFieldVerdict`: `NUMERIC_VALUE_TYPES`), so `summary` is
 *    one of them and `autonumber`, whose value is text, is not.
 *
 * ## Not judged here
 *
 *  - A leaf of no declared type, and a `formula` leaf: its return type is not
 *    on the object graph, and the spec's own verdicts defer it.
 *  - A `select` or `lookup` filter: its values come from its options, so
 *    whether they fit the field is a question about the options.
 *  - A `globalFilters` entry with no `type`: the renderer gives it the type of
 *    the field it is bound to, and the spec declares no default for the key.
 */

import {
  filterOperatorFieldTypeFit,
  MULTI_OPTION_TYPES,
  numberComparandFieldVerdict,
  SINGLE_OPTION_TYPES,
  STRING_VALUE_TYPES,
} from '@objectstack/spec/data';

/** What the call site knows about the binding being judged. */
export interface FilterFieldTypeSite {
  /** The filter's declared `type` (`globalFilters[].type`). */
  filterType: string | undefined;
  /** The filter's name, the `filterBindings` key. */
  filterName: string;
  /** The effective field, as the widget binds it. */
  field: string;
  /** The declared type of the column the field resolves to. */
  leafType: string;
  /** `true` when the widget re-targets the filter through `filterBindings`. */
  explicit: boolean;
  /** The widget's dataset object, named in the remedy. */
  datasetObject: string;
  /** The provenance prefix the call site's other findings start with. */
  provenance: string;
}

/** A refusal's two author-facing lines. */
export interface FilterFieldTypeRefusal {
  message: string;
  hint: string;
}

/** The field types whose stored value is text: a number is compared with them as text. */
function holdsText(type: string): boolean {
  return STRING_VALUE_TYPES.has(type) || SINGLE_OPTION_TYPES.has(type) || MULTI_OPTION_TYPES.has(type);
}

/**
 * The remedy line, shaped like the date half's: re-point or opt out, plus the
 * filter type that compares this field, where one of the two others does.
 */
function remedy(site: FilterFieldTypeSite, wanted: string, retype: string | undefined): string {
  const repoint = site.explicit
    ? `Point filterBindings: { ${site.filterName}: '<field>' } at ${wanted} of \`${site.datasetObject}\``
    : `Re-target this widget with filterBindings: { ${site.filterName}: '<field>' } to ${wanted} of \`${site.datasetObject}\``;
  const typed = retype ? `, change the filter to \`type: '${retype}'\` if \`${site.field}\` is the field it means` : '';
  return `${repoint}${typed}, or opt out with filterBindings: { ${site.filterName}: false }.`;
}

/**
 * The refusal for a `number` or `text` filter bound to a field it cannot
 * compare, or `undefined` when the binding fits or is not judged here.
 */
export function judgeFilterFieldType(site: FilterFieldTypeSite): FilterFieldTypeRefusal | undefined {
  const { filterType, field, leafType, provenance } = site;

  if (filterType === 'number') {
    if (numberComparandFieldVerdict({ type: leafType }) !== 'not-judged') return undefined;
    return {
      message:
        `${provenance}\`${field}\` is a \`${leafType}\` field: a number filter needs a numeric field, and ` +
        (holdsText(leafType)
          ? `compares the number typed with this one as text, so it matches only a value spelled exactly as that number`
          : `compares this one with a number it never holds, so the widget counts no row or its query is refused`),
      hint: remedy(site, 'a number, currency or percent field', holdsText(leafType) ? 'text' : undefined),
    };
  }

  if (filterType === 'text') {
    if (filterOperatorFieldTypeFit('$contains', { type: leafType }) !== 'unfit') return undefined;
    return {
      message:
        `${provenance}\`${field}\` is a \`${leafType}\` field: a text filter searches it for the text typed, ` +
        `and the query refuses a text search on a field that holds no text, so the widget fails to load ` +
        `whenever the filter holds a value`,
      hint: remedy(site, 'a text field', numberComparandFieldVerdict({ type: leafType }) === 'judged' ? 'number' : undefined),
    };
  }

  return undefined;
}
