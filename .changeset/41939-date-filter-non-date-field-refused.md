---
'@objectstack/lint': minor
'@objectstack/spec': minor
'@object-ui/console': minor
'@objectstack/console': minor
---

fix(lint): a dashboard date filter bound to a field that is not a date or datetime field is refused at publish; Studio's Date row offers date fields only, and every filter row stores the field publish reads

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered ui-dashboard-date-filter-field-not-date-refused -->

A dashboard date filter compares its field against a date window. Bound to a select, number or relationship field, the widget's query matched no row, so the tile read zero with no error, and save and publish both accepted it. A `text` field holding fixed-width ISO date text (`2026-09-19`) counts the right rows today, because that text orders like the calendar; it is refused from this release too, because the rule reads the declared type.

- **Refused by `dashboard-filter-field-unknown`.** The rule already refused a filter field that does not exist. It now also refuses a date filter (the built-in `dateRange`, or a `globalFilters` entry of `type: 'date'`) whose effective field has a declared type other than `date` or `datetime`. The effective field is the dashboard's `dateRange.field` (or `created_at`) or the widget's `filterBindings` re-target. Publish answers `422 INVALID_METADATA` with the rule id; a draft save still saves and its diagnostics report the same verdict; `os validate` reports it as an error finding under the rule id. A field with no declared type is not judged.
- **Studio's filter rows.** In a widget's Filter Bindings section, the field picker of the Date row (and of any date-typed global filter) lists only the dataset's `type: 'date'` dimensions; other rows still list every dimension. Every row now stores the object field a dimension reads (its `field`, else its name), not the dimension's name, so a value Studio offers is one publish accepts: before, a dimension named apart from its field (`close_quarter` over `close_date`) was stored by name and publish refused it as an unknown field. Two dimensions over one field are one option.

To fix a refused dashboard, point the binding at a date or datetime field (`filterBindings: { dateRange: 'signed_on' }`), re-type a `text` field that holds ISO date text to `date` (or `datetime`; saving the object with the new type answers 409 `destructive_change` until the save is forced, and `os migrate plan` lists no column change for it, so the column stays textual), or opt the widget out (`filterBindings: { dateRange: false }`). A refused `dateRange.field` on the dashboard takes the same fix: name a date or datetime field there.
