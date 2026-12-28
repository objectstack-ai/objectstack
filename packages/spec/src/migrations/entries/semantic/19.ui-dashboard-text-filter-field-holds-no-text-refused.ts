// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #42096 — an accept-set narrowing with no conversion: which text field the
// filter was meant to land on, whether it should be a number or date filter
// instead, or whether the widget should opt out, is the author's choice.
export const entry: SemanticMigration = {
  id: 'ui-dashboard-text-filter-field-holds-no-text-refused',
  surface:
    'dashboard `globalFilters` entries of `type: \'text\'`, judged at each bound widget on the EFFECTIVE field: '
    + 'the filter\'s `field`, unless the widget\'s `filterBindings` re-targets it (dotted paths included)',
  replacement:
    'one of three edits, each accepted by the rule: the binding (or the global filter\'s `field`) pointed at a '
    + 'field that holds text (a text, option, relationship, autonumber or file field); or the filter re-typed to '
    + 'the type that compares its field (`type: \'number\'` over a numeric field, `type: \'date\'` over a date or '
    + 'datetime field); or the widget opted out with `filterBindings: { NAME: false }`.',
  reason:
    'A text filter searches its field for the text typed (`$contains`). Bound to a field whose declared type can '
    + 'never store a string (numeric, boolean, date, datetime, time, structured JSON), the engine refuses that '
    + 'search with `INVALID_FILTER` 400, so the widget failed to load whenever the filter held a value, yet save, '
    + 'publish and `os validate` all accepted it: `dashboard-filter-field-unknown` judged only that the field '
    + 'exists. The same rule now also refuses a text filter whose effective field is one the engine refuses a '
    + 'text search on (`filterOperatorFieldTypeFit`, the engine door\'s own judgement): `os validate` and '
    + '`os build` report it, and publish answers `422 INVALID_METADATA` (a draft still saves and its '
    + '`_diagnostics` report the same verdict). A `formula` field is refused under its own entry, '
    + '`dataset-filter-on-formula-field-refused`, and a field with no declared type is not judged. There is no mechanical rewrite: a conversion cannot know which field or filter type the author '
    + 'meant. A stored dashboard still loads and renders as before; a draft of it still saves, and its next '
    + 'publish is refused until the binding is fixed.',
  acceptanceCriteria:
    'Every text filter lands, at each widget it scopes, on a field that holds text (or the filter is re-typed, '
    + 'or the widget opts out). `os validate` reports no `dashboard-filter-field-unknown` finding, and each '
    + 'affected dashboard publishes.',
  relevantWhen: { kind: 'stack-declares', keys: ['dashboards'] },
};
