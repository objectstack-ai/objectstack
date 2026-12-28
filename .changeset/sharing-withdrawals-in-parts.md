---
'@objectstack/plugin-sharing': patch
---

A withdrawal of many grants is done in parts, inside the same write

A sharing rule's grants, and the shares of a deleted record, are withdrawn
in parts of a bounded size, in the write that calls for it. A grant of a person
the rule still reaches, and one given by hand, is not touched.

A withdrawal that fails after its write committed is logged at `error`, naming
its consequence and the remedy, and the rule's whole pass, which withdraws the
same grants, is queued; if that pass fails too, the log says so at `error`. A
declared rule whose recipients could not be checked at startup has that pass run
after the server listens. When the shares of a deleted record could not be
withdrawn, a sweep of its object is queued. No write is refused for it.

Clause-②: no

Metadata-protocol: none
