---
'@object-ui/types': patch
'@object-ui/data-objectstack': patch
---

feat(ui): a data source can write different changes to many records in one call

Clause-②: yes (widening) — adds the optional `DataSource.updateRecords` with its types `RecordUpdate` and `RecordUpdateOutcome`; no metadata key is added or narrowed
Metadata-protocol: none

- `DataSource` has a new optional method, `updateRecords`: `{ id, data, ifMatch? }` for each record, answered with one outcome per record in the same order. A refused record is an outcome with the server's code and reason, and never stops the others; a record that somebody else changed since is the code `CONCURRENT_UPDATE`. `ObjectStackAdapter` implements it over `updateMany`, at most 200 records a request. `bulkUpdate` still writes one patch to many ids.
