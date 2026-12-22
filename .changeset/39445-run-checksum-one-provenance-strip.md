---
'@objectstack/metadata-protocol': patch
'@objectstack/service-automation': patch
---

refactor(automation): a flow run's checksum drops provenance stamps with the metadata write door's own function

Clause-②: yes
Metadata-protocol: none

`@objectstack/metadata-protocol` now exports `stripDerivedProvenance`, the function its write door uses to drop the server-derived `_packageId`, `_packageVersion` and `_provenance` keys before it stores a metadata body. `@objectstack/service-automation` calls it when it computes the content checksum a flow run records, instead of keeping its own copy of the key list. The two can no longer drift apart. No behaviour changes: every flow keeps the checksum it had.
