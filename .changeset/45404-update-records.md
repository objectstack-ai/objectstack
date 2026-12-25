---
'@object-ui/types': patch
'@object-ui/data-objectstack': patch
'@object-ui/plugin-grid': patch
---

feat(ui)!: a data source can write different changes to many records in one call; the unused `useCellClipboard` hook is retired

Clause-②: yes (narrowing) — adds the optional `DataSource.updateRecords` with its types `RecordUpdate` and `RecordUpdateOutcome`, and removes the published `@object-ui/plugin-grid` export `useCellClipboard` with its three types; no metadata key is added or narrowed
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-export-retired @object-ui/plugin-grid#useCellClipboard) A React hook with no metadata surface: no authored key and no stored row reads it, so there is nothing for objectstack migrate meta to rewrite; the compiler carries the break. -->

- `DataSource` has a new optional method, `updateRecords`: `{ id, data, ifMatch? }` for each record, answered with one outcome per record in the same order. A refused record is an outcome with the server's code and reason, and never stops the others. `ObjectStackAdapter` implements it over `updateMany`, at most 200 records a request. `bulkUpdate` still writes one patch to many ids.

**BREAKING** for code that imported `useCellClipboard`, `CellRange`, `UseCellClipboardOptions` or `UseCellClipboardResult` from `@object-ui/plugin-grid`. Nothing in the console used the hook, and it checked neither permissions nor values. No metadata changes.

- FROM `useCellClipboard` TO your own copy and paste handlers: to copy, join the cells with tabs and lines; to write what was pasted, call `DataSource.updateRecords`.
