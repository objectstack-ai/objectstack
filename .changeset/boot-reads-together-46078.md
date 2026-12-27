---
"@objectstack/plugin-security": patch
"@objectstack/metadata-protocol": patch
---

Clause-②: no
Metadata-protocol: none

perf(boot): one read tells which renamed positions still have holders, and the index checks after a schema sync run together

A boot read the position assignments once for every old position name an app declares, one after another, and the index checks of six tables waited for each other. On a remote database each was a round trip the first visitor waited for. What is carried, built and reported is unchanged.
