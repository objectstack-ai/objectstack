// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #42096 — an accept-set narrowing with no conversion: which numeric field the
// filter was meant to land on, whether it should be a text filter instead, or
// whether the widget should opt out, is the author's choice.
export const entry: SemanticMigration = {
  id: 'ui-dashboard-number-filter-field-not-numeric-refused',
  surface:
    'dashboard `globalFilters` entries of `type: \'number\'`, judged at each bound widget on the EFFECTIVE field: '
    + 'the filter\'s `field`, unless the widget\'s `filterBindings` re-targets it (dotted paths included)',
  replacement:
    'one of three edits, each accepted by the rule: the binding (or the global filter\'s `field`) pointed at a '
    + 'numeric field of the widget\'s dataset object (`number`, `currency`, `percent`, `rating`, `slider`, '
    + '`progress` or `summary`); or the filter re-typed to `type: \'text\'` when the field it means is a text '
    + 'field; or the widget opted out with `filterBindings: { NAME: false }`.',
  reason:
    'A number filter sends an equality with the number typed. Bound to a field that exists but is not numeric, '
    + 'it never compares numbers: over a text or option field the engine compares the number as text, so `5` '
    + 'matches the stored `"5"` and never `"5.0"` or `"05"`; over a boolean field the widget\'s query is refused '
    + 'with `INVALID_FILTER`; over a date, time, relationship, autonumber or JSON field it compares a value the '
    + 'field never holds. Save, publish and `os validate` all accepted it: `dashboard-filter-field-unknown` judged '
    + 'only that the field exists. The same rule now also refuses a number filter whose effective field has a '
    + 'declared type outside the numeric class: `os validate` and `os build` report it, and publish answers '
    + '`422 INVALID_METADATA` (a draft still saves and its `_diagnostics` report the same verdict). A `formula` '
    + 'field is refused under its own entry, `dataset-filter-on-formula-field-refused`, and a field with no declared '
    + 'type is not judged. There is no mechanical rewrite: a conversion cannot '
    + 'know which field the author meant, and re-typing the filter or opting the widget out on their behalf would '
    + 'silently change what it counts. A stored dashboard still loads and renders as before; a draft of it still '
    + 'saves, and its next publish is refused until the binding is fixed.',
  acceptanceCriteria:
    'Every number filter lands, at each widget it scopes, on a numeric field (or the filter is re-typed, or the '
    + 'widget opts out). `os validate` reports no `dashboard-filter-field-unknown` finding, and each affected '
    + 'dashboard publishes.',
  relevantWhen: { kind: 'stack-declares', keys: ['dashboards'] },
};
