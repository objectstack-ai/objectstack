---
'@objectstack/service-analytics': patch
---

fix(analytics): a report shows a unit's name instead of its code

Clause-②: no
Metadata-protocol: none

A report, chart or dashboard filter grouped by a unit of measure showed the stored code (`H87`) where a list, a form and a record page show the unit's name (ADR-0158). The dataset query now labels it the same way, so the table, its headings, the export and a dashboard filter's choices all read alike:

- a standard unit shows the platform's name in the reader's language (`piece`, `件`);
- an organization's own unit shows the label of its Unit of Measure record;
- a retired unit, a code no unit has, and a unit the reader may not read keep the bare code. A reader without access to the units still gets the report.

It applies to a `text` field with `unitConfig: { unitMode: 'code' }`, and to a plain `text` field that a quantity on the same object names as its `unitField`.

When two units share a label, each shows its code beside it, for example `Box (BOX_12)` and `Box (BOX_24)`, so a cross-tab and a grouped summary keep them apart. Sorting by the unit sorts by the label. Filters and drill-down still use the stored code, which the answer carries in `drillRawRows` as before.

A client that read the unit code out of `rows` reads it from `drillRawRows` instead, as it already does for a select or lookup dimension.
