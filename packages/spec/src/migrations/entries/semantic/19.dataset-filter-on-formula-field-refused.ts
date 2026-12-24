// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #44429 — an accept-set narrowing with no conversion: which stored field
// stands for the formula, or whether the condition goes, is the author's
// choice. The analytics service already refuses the same key when a query is
// built (#44367); this is that verdict one door earlier.
export const entry: SemanticMigration = {
  id: 'dataset-filter-on-formula-field-refused',
  surface:
    'a filter keyed on a `formula` field in one of these places: a dataset\'s own `filter` and a measure\'s '
    + '`filter` (`dataset-filter-field-virtual`), a dashboard widget\'s `filter` (`widget-filter-field-virtual`), the '
    + 'effective field of a dashboard `dateRange` or `globalFilters` entry on each bound widget, `filterBindings` '
    + 'included (`dashboard-filter-field-virtual`), and a report\'s or joined block\'s `runtimeFilter` '
    + '(`report-filter-field-virtual`). A dotted path is judged on the related object\'s field it ends on. The '
    + 'report a page metric tile opens (`drillDown.report`) is not judged',
  replacement:
    'one of three edits, each accepted by the rules: filter on the stored fields the formula reads; or keep the '
    + 'value in a stored field written when its sources change, and filter on that; or, when a dimension of the same '
    + 'name reads a stored field, write that field\'s path as the key (`batch.expires_on`). A widget can also leave '
    + 'a dashboard filter with `filterBindings: { NAME: false }`.',
  reason:
    'A `formula` field is computed when a record is read and has no stored column, so no driver can filter by it: '
    + 'the dataset query answers `400 INVALID_FIELD`, and every report and widget that carries the filter shows that '
    + 'error and no numbers. The metadata saved, published and passed `os validate` all the same. `os validate` and '
    + '`os build` now report it, and publish answers `422 INVALID_METADATA` for a dataset, dashboard or report. There '
    + 'is no mechanical rewrite: a conversion cannot know which stored field the author means. Stored metadata still '
    + 'loads, and its next publish is refused until the filter is fixed. An object of another package that the stack '
    + 'does not carry is not judged.',
  acceptanceCriteria:
    'os validate reports no dataset-filter-field-virtual, widget-filter-field-virtual, '
    + 'dashboard-filter-field-virtual or report-filter-field-virtual error; every dataset, dashboard and report the '
    + 'package carries publishes.',
  relevantWhen: { kind: 'stack-declares', keys: ['datasets', 'dashboards', 'reports'] },
};
