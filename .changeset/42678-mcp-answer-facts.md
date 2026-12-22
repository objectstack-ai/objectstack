---
'@objectstack/service-analytics': patch
'@objectstack/runtime': patch
---

fix(service-analytics,runtime): `query_dataset`'s source line states the filter, and `list_actions` marks an update its caller cannot make

Clause-②: no
Metadata-protocol: none

- **`query_dataset`.** `sourceLine`, the sentence an agent cites as the answer's source, left out the `runtimeFilter` the figure was computed under, so the same metric for two quarters was cited by one identical line. The line now ends with that filter, as compact JSON: operators, values and relative-date tokens exactly as the caller sent them, and a field shown by its label when a dimension of the dataset labels it (its own name otherwise). A filter that would take the line past 280 characters is cut and ends in `…`; `provenance.runtimeFilter` still carries it whole. With no filter the line is what it was. The line does not say whether row-level access narrowed the records behind the figure.
- **`list_actions`.** An `operation: 'update'` action on an object the caller has no edit permission on was listed as runnable, and `run_action` then refused it `403` `PERMISSION_DENIED`. It is now listed with `unavailable: { code: 'PERMISSION_DENIED', reason }`, `reason` being the refusal's sentence in the caller's language. The action is still listed, and what `run_action` answers is unchanged. A refusal that depends on the record (row-level access) is not marked: `run_action` answers it when a record is named. Nothing is marked when the security service cannot answer.
