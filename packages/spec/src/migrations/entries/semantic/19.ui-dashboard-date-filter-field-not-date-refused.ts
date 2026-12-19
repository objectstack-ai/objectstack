// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #41939 — an accept-set narrowing with no conversion: which date or datetime
// field the filter was meant to land on, or whether the widget should opt out,
// is the author's choice.
export const entry: SemanticMigration = {
  id: 'ui-dashboard-date-filter-field-not-date-refused',
  surface:
    'dashboard date filters — the built-in `dateRange` and every `globalFilters` entry of `type: \'date\'` — '
    + 'judged at each bound widget on the EFFECTIVE field: the dashboard `dateRange.field` (default `created_at`) '
    + 'or the filter\'s `field`, unless the widget\'s `filterBindings` re-targets it (dotted paths included)',
  replacement:
    'one of three edits, each accepted by the rule: the binding (or `dateRange.field` / the global filter\'s '
    + '`field`) pointed at a `date` or `datetime` field of the widget\'s dataset object; or, when the bound field '
    + 'is a `text` field that already holds ISO date text, that field re-typed to `date` (or `datetime`), the object '
    + 'save then answering 409 `destructive_change` until forced (`os migrate plan` lists no column change for it); or the widget opted out with '
    + '`filterBindings: { NAME: false }`.',
  reason:
    'A date filter lowers to a `{ $gte, $lte }` window over ISO dates. Bound to a field that exists but holds no '
    + 'date (select, number, a relationship), the window matched no row, so the widget read zero '
    + 'with no error, and save, publish and `os validate` all accepted it: `dashboard-filter-field-unknown` judged '
    + 'only that the field exists. A `text` field is the exception: when it holds fixed-width ISO date text '
    + '(`2026-09-19`), the window compares it as text, which orders like the calendar, so such a widget counts '
    + 'the right rows today. The same rule now also refuses a date filter whose effective field has a declared '
    + 'type other than `date` or `datetime`: `os validate` and `os build` report it, and publish answers '
    + '`422 INVALID_METADATA` (a draft still saves and its `_diagnostics` report the same verdict); the rule reads '
    + 'the declared type, not the stored values, so that working `text` binding is refused too, and its finding '
    + 'says so and names the re-type. A field with no declared type '
    + 'is not judged. There is no mechanical rewrite: a '
    + 'conversion cannot know which date field the author meant, and opting the widget out on their behalf '
    + 'would silently widen what it counts. A stored dashboard still loads and renders as before; a draft '
    + 'of it still saves, and its next publish is refused until the binding is fixed.',
  acceptanceCriteria:
    'Every date filter lands, at each widget it scopes, on a `date` or `datetime` field (or the widget opts '
    + 'out). `os validate` reports no `dashboard-filter-field-unknown` finding, and each affected dashboard '
    + 'publishes and its widgets count the rows in the chosen window.',
  relevantWhen: { kind: 'stack-declares', keys: ['dashboards'] },
};
