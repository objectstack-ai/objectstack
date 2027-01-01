// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Filter placeholders (`validate-filter-tokens.ts`) ──────────────────────

export const FILTER_TOKEN_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'filter-token-unknown',
  covers: 'which placeholders a filter value resolves',
  paragraphs: [
    'A filter value travels as JSON, so a user- or time-scoped filter writes a placeholder that is ' +
      'resolved just before the query: `{ owner_id: \'{current_user_id}\', created_at: { $gte: ' +
      '\'{week_start}\' } }`. Only a whole-string placeholder counts (`{token}`, or `${token}`); a value ' +
      'that merely contains braces is left alone.',
    // The context tokens and the period keys are held equal to `CONTEXT_TOKENS` and
    // `PERIOD_KEY_TOKENS` (`@objectstack/spec/data`) by the rule's test.
    'Three vocabularies resolve in a filter value. The context tokens: `{current_user_id}`, ' +
      '`{current_org_id}`. The date macros: the instants `{today}`, `{yesterday}`, `{tomorrow}` and ' +
      '`{now}`; the start and end of the current, last or next week, month, quarter or year ' +
      '(`{current_quarter_start}`, `{last_year_end}`), with bare aliases for the current period ' +
      '(`{week_start}`, `{month_end}`); and counted offsets in minutes, hours, days, weeks, months or ' +
      'years (`{30_days_ago}`, `{2_weeks_from_now}`). The period keys: `{current_iso_week}`, the ' +
      'current ISO week\'s key such as `2026-W47`, which is text, not a date, for a field that stores ' +
      'ISO week keys.',
    'One position takes more: the `drillDown.filter` of an `object-chart` component on a page, which a ' +
      'click on the chart fills before the query. There a whole-string `${event.category}`, ' +
      '`${event.categoryLabel}`, `${event.series}`, `${event.seriesLabel}` or `${event.value}` is the ' +
      'clicked value. `{event.category}` without the `$`, and a pivot\'s `${event.rowKey}` and ' +
      '`${event.colKey}`, are refused there too. Not every chart carries every name: a click on a funnel ' +
      'stage names no series and no series label, and a scatter, treemap or sankey chart may name no ' +
      'series label. A field compared with a name the click does not carry loses its condition, so ' +
      'the list is wider than the filter reads; on a dataset chart split by a second dimension such a ' +
      'click opens nothing. Use `category` unless the chart always has the other.',
    'Anything else does not resolve: the data engine refuses the query (`FILTER_TOKEN_UNKNOWN`, 400) ' +
      'rather than compare the placeholder as a literal string, so the surface never shows the data the ' +
      'filter meant. The rule makes that an error at build time, where an author — or an AI correcting ' +
      'from `os validate` — sees it before anyone opens the surface. A near miss spelled the way ' +
      'another part of the platform spells it (`{current_user}`, `{user_id}`, ' +
      '`{current_organization_id}`) gets a "Did you mean" naming the token meant. A literal value that ' +
      'really looks like a placeholder cannot be filtered on: rename the value.',
    'The record-context token `{record_id}` is the id of the record a `type: \'record\'` page shows, ' +
      'so it resolves only in a filter on a component of such a page. Every other surface this rule ' +
      'walks — list views and the rest of an object definition, dashboard widgets, reports, datasets, ' +
      'apps, and `home`, `app`, `utility` and `list` pages — has no record in context, and there the ' +
      'server refuses the query rather than count every record or none. Move the filter onto a record ' +
      'page\'s component, filter on a concrete id, or scope to the signed-in user with ' +
      '`{current_user_id}`.',
    'Walked: the `filter`, `filters` and `runtimeFilter` subtrees of dashboards, objects, views, ' +
      'reports, datasets, pages and apps. Not walked: navigation `recordId` and `params`, which resolve ' +
      'the app-context selector vocabulary, not a filter\'s.',
  ],
};
