// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// ── Paragraphs more than one family references ────────────────────────────
// Written once here and imported by every family file whose entries name
// them, so the families cannot drift apart.

/**
 * What an unprovisioned anchor is — the cause half of every read-side anchor
 * id (`dashboard-filter-field-unprovisioned`, `react-chart-field-unprovisioned`,
 * `sort-field-unprovisioned`, `searchable-field-unprovisioned`,
 * `page-field-unprovisioned`, `flow-template-field-unprovisioned`,
 * `ai-context-field-unprovisioned`).
 * The rule files share its verdict clause, `unprovisionedAnchorVerdict()`, or
 * its long form, `unprovisionedAnchorCause()`.
 */
export const UNPROVISIONED_ANCHOR_CAUSE =
  'The registry injects system columns — the ownership and audit anchors such as `owner_id`, ' +
  '`created_at` and `created_by` — into objects. On an ADR-0015 external object the remote ' +
  'database owns the schema, so the platform registers these anchors without provisioning a ' +
  'column: the name resolves, but no storage stands behind it.';

/**
 * The three ways out of an unprovisioned anchor, which the one-line `fix:` of
 * the converted anchor ids (`unprovisionedAnchorFix()`) names without the how:
 * `sort-field-unprovisioned`, `searchable-field-unprovisioned`,
 * `react-chart-field-unprovisioned`, `dashboard-filter-field-unprovisioned`,
 * `page-field-unprovisioned`, `flow-template-field-unprovisioned`,
 * `ai-context-field-unprovisioned` and the hook,
 * action and flow-node write-anchor ids write it out.
 */
export const UNPROVISIONED_ANCHOR_REMEDY =
  'To fix it, check the remote table. If it really carries the column, declare it in the object\'s ' +
  'own `fields`, mapped to the remote column through the external binding\'s `columnMap`, so the name ' +
  'resolves to a column you vouch for. If it does not, drop the reference, or opt the object out of ' +
  'the injection: `ownership: \'none\'` for the ownership anchors, `systemFields: { audit: false }` ' +
  'for the audit family.';

/**
 * [#32449] The table's rows in words — shared by the two authoring surfaces
 * whose declarations reach the engine's `aggregate` door (an `object-grid`'s
 * `aggregations`, a list view's column summaries). Written by hand from
 * `AGGREGATE_FIELD_TYPE_COMPATIBILITY`: the rules' tests check that its key
 * facts are present, not that its type lists equal the table's.
 */
export const AGGREGATE_PAIR_ROWS =
  'Before that door, the same pair answered a number that depends on the backend: `sum` over a text ' +
  'field read `0`, `sum` over a `datetime` added the years on SQLite, and PostgreSQL had no such ' +
  'function. `sum` accepts number, currency, rating, slider, progress, summary, boolean and toggle; ' +
  '`avg` the same plus percent; `min` and `max` the numeric types, date, datetime, time, boolean and ' +
  'toggle (an extreme of a date is the earliest or latest value, drawn as the field draws it) — never ' +
  'text, option values or references, whose order is collation-dependent. `count_distinct` accepts ' +
  'every type except the JSON-stored ones (json, composite, repeater, record, location, address, ' +
  'vector, multiselect, checkboxes, tags) and a field declared `multiple: true`, whose values no two ' +
  'backends compare alike; `count` accepts every type.';
