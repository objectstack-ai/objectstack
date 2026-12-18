---
'@objectstack/lint': minor
'@objectstack/spec': minor
'@object-ui/console': minor
'@objectstack/console': minor
---

fix(lint): a dashboard date filter bound to a field that holds no date is refused at save and publish, and Studio's Date row offers date fields only

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered ui-dashboard-date-filter-field-not-date-refused -->

A dashboard date filter compares its field against a date window. Bound to a text, select, number or relationship field, the widget's query matched no row, so the tile read zero with no error, and save and publish both accepted it.

- **Refused by `dashboard-filter-field-unknown`.** The rule already refused a filter field that does not exist. It now also refuses a date filter (the built-in `dateRange`, or a `globalFilters` entry of `type: 'date'`) whose effective field has a declared type other than `date` or `datetime`. The effective field is the dashboard's `dateRange.field` (or `created_at`) or the widget's `filterBindings` re-target. Publish answers `422 INVALID_METADATA` with the rule id; a draft save still saves and its diagnostics report the same verdict; `os validate` reports it as an error finding under the rule id. A field with no declared type is not judged.
- **Studio's Date row.** In a widget's Filter Bindings section, the field picker of the Date row (and of any date-typed global filter) lists only the dataset's `type: 'date'` dimensions. Other rows still list every dimension.

To fix a refused dashboard, point the binding at a date or datetime field (`filterBindings: { dateRange: 'signed_on' }`), or opt the widget out (`filterBindings: { dateRange: false }`). A refused `dateRange.field` on the dashboard takes the same fix: name a date or datetime field there.
