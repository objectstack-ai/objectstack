---
'@objectstack/spec': patch
'@objectstack/service-analytics': patch
'@objectstack/mcp': patch
'@objectstack/runtime': patch
---

fix(spec,service-analytics,mcp,runtime): the filter of a metric answer names a field that no dimension reads

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — `skills/objectstack-ask` cites the answer's `sourceLine` as given, which stays true; no skill page lists the members of `provenance`

A metric answer named a field of its filter only where a dimension of the dataset reads it, or where the field stores several values. Any other field kept its internal name, and a select value of it its stored code, in `sourceLine` and under "How this was computed": `sync_status: synced`. `query_dataset` now lists such a field in `provenance.filterFields` under its own label, with the options the filter compares, in the caller's language: `Sync Status: Synced`. A field of a related record is named by the labels along its path, joined by a dot.

The label and the options come from the object as the caller is served it, so a field the caller is not served stays as sent, as does one whose dimension the caller may not use. The caller is told them only after the query ran, which refuses a filter on a field the caller may not read. A field whose label would read as another field of the filter keeps its name, and no longer takes the label from the other one.

`readFieldLabel`, which a host hands `AnalyticsService.datasetTools`, may answer one more member, `options`: the field's select options, labelled for the answer's locale. A host that leaves it out has the values named by the declared options. Nothing to change on upgrade.
