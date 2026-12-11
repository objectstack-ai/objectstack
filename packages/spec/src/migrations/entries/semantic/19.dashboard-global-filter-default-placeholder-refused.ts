// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// #35396 — the filter-placeholder rule (`filter-token-unknown`, @objectstack/lint)
// now judges a dashboard global filter's string `defaultValue`, as it already
// judged a value inside a filter. It narrows what `os validate`, `os build` and
// `os lint` accept; no key is removed, so there is no tombstone, and the rule
// runs in the CLI only, so the publish door is unchanged. Not converted: which
// placeholder a misspelt one meant is a judgement.
export const entry: SemanticMigration = {
  id: 'dashboard-global-filter-default-placeholder-refused',
  surface:
    'dashboards[].globalFilters[].defaultValue — a string default of a filter that is not of type date '
    + '(text, select, number, lookup or no type), written as one placeholder (`{…}` or `${…}`) that resolves '
    + 'in no filter vocabulary, or `{record_id}`, which a dashboard has no record to resolve',
  replacement:
    'a placeholder the query resolves: a context token (`{current_user_id}`, `{current_org_id}`, …), a date '
    + 'macro (`{today}`, …) or a period key (`{current_iso_week}`), or a literal value with no braces. '
    + '`os explain filter-token-unknown` lists the vocabularies.',
  reason:
    'A text filter\'s string default seeds the filter variable and reaches the widgets\' query as a filter '
    + 'value, where its placeholder is resolved; one that resolves in no vocabulary is refused at query time '
    + 'with `FILTER_TOKEN_UNKNOWN`, 400, so every widget the filter reaches fails each time the dashboard '
    + 'opens. The rule already refused that placeholder inside a filter condition, but the default is not a '
    + 'filter condition, so it passed `os validate` and failed only when a user opened the dashboard. There '
    + 'is no mechanical rewrite: the misspelt token may have meant any of several, and a literal that merely '
    + 'looks like a placeholder must be renamed by its author. A `type: \'date\'` default is unchanged: the '
    + 'schema already judges its vocabulary at parse.',
  acceptanceCriteria:
    '`os validate` reports no `filter-token-unknown` finding at any `dashboards[N].globalFilters[M].defaultValue`, '
    + 'and each such dashboard opens with its default applied and every widget it reaches answering data.',
  relevantWhen: { kind: 'stack-declares', keys: ['dashboards'] },
};
