// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #34308 — an accept-set narrowing with no conversion: which date dimension
// to declare, and over which field, is the author's choice, and the fix is on
// the dataset, not on the dashboard the rule refuses.
export const entry: SemanticMigration = {
  id: 'dashboard-compare-date-key-undeclared-refused',
  surface:
    'dashboard.widgets[] with `compareTo` (a metric, table or chart that draws a comparison) — the date key each '
    + 'closed date window of that widget is sent under: the dashboard `dateRange.field` (default `created_at`, or '
    + 'the widget\'s `filterBindings.dateRange` re-target) and every `{ $gte, $lte }` date window in the widget\'s '
    + 'own `filter`, judged against the `dimensions` of the widget\'s dataset',
  replacement:
    'Declare a date dimension on the dataset named after the key: `{ name: KEY, field: KEY, type: \'date\' }`. '
    + 'For a related record\'s field (`account.founded_at`), which no dimension name can carry, declare exactly one '
    + 'date dimension over that field under any snake_case name. Pointing `compareTo.dimension` at another '
    + 'declared dimension does not fix it.',
  reason:
    'Once a compare widget runs its comparison (with a named `compareTo.dimension`, only when the filter can date '
    + 'that key), it moves every closed date window of its filter into the dataset query\'s `timeDimensions`, '
    + 'each under the filtered field\'s name, and the dataset query door refuses a dimension the dataset does not '
    + 'declare. The dashboard date range names a field of the object, not a dimension of the dataset, so '
    + 'a dashboard passed every save and publish check and its comparison was refused when it rendered. The lint rule '
    + '`dashboard-compare-date-key-undeclared` now refuses it at `os validate`, `os build` and the metadata save '
    + 'and publish door (`422 INVALID_METADATA`). There is no mechanical rewrite: the fix is a dataset '
    + 'declaration the author chooses. A stored dashboard still loads; its next save or publish is refused until '
    + 'the dataset declares the dimension.',
  acceptanceCriteria:
    '`os validate` reports no `dashboard-compare-date-key-undeclared` finding, and each affected dashboard '
    + 'publishes and its compare widgets render a comparison. Measured before the change: the four compare '
    + 'widgets authored in this repository (all in the CRM example) send only declared dimensions.',
  relevantWhen: { kind: 'stack-declares', keys: ['dashboards'] },
};
