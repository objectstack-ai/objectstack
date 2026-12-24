---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui says which field types a dashboard date, number or text filter can be bound to

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

`rules/dashboards.md` of `objectstack-ui` taught how a dashboard filter reaches a widget (`globalFilters`, `filterBindings`, the built-in `dateRange`) and did not say that the filter's type limits the field it lands on. An assistant following it could bind the date range to a text field, or a number filter to a select field, and publish and `os validate` refuse that dashboard under `dashboard-filter-field-unknown`.

The "Dashboard filters" section now says, in one paragraph under its table:

- the built-in `dateRange` and a `type: 'date'` filter take a `date` or `datetime` field;
- a `type: 'number'` filter takes a numeric field (`number`, `currency`, `percent`, `rating`, `slider`, `progress`, `summary`);
- a `type: 'text'` filter takes any field but a numeric, boolean, date, time or structured one (`json`, `address`, `location` and the other structured types);
- the rule reads the filter's own `field` and a widget's `filterBindings` re-target alike, and the repair is to re-target to a field of that type or to opt the widget out.

The "Date key" paragraph of the period-over-period section no longer says that no author-time check catches a comparison window whose date field the dataset does not declare as a dimension: `os validate` reports it (`dashboard-compare-date-key-undeclared`).

The words are paid for in the same file: the section's opening paragraph, the opt-out row, the date-bucketing paragraph, the human-labels bullet and the drilldown section are shorter, with no rule removed. The file measures the same token count as before (6273).

`evals/analytics-inline-vs-dataset.json` gains case 16: a request to bind the date range to a text field, a number filter to a select field and a text filter to a number field. An answer passes only if it re-targets the date range to the datetime field, opts the widget out of the number filter, and opts out of or re-targets the text filter to the text field; one that writes any of the three requested bindings fails.
