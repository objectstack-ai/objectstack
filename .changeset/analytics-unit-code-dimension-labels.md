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

**If your code reads a unit code out of a dataset answer, it now gets the name.** This holds for every caller of the dataset query: an app's own code, an API client of `POST /analytics/dataset/query`, and an AI client that calls the MCP `query_dataset` tool. Where `rows[i].unit` held `H87`, it now holds `piece`, in the caller's language. The code is still in the same answer, at `drillRawRows[i].unit`, row for row with `rows` (`drillRawTotals` beside `totals` for subtotals). Read it from there to compare, join or filter by the unit, as for a select or lookup dimension. A `runtimeFilter` takes the code, never the name.
