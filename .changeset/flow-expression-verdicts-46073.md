---
"@objectstack/service-automation": patch
---

Clause-②: no
Metadata-protocol: none

perf(automation): registering a flow again does not parse its expressions again

A boot registers every flow twice and a reload judges every flow again. An expression judged before in this process, against the same object schema, now gives its answer without being parsed. Every flow is still judged at every registration, with the same refusals and the same log lines.
