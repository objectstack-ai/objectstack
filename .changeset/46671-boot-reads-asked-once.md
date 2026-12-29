---
'@objectstack/core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/service-settings': patch
---

perf(core): a boot asks the settings tables and the stored metadata rows once, not once per namespace and type

Clause-②: yes (widening)
Metadata-protocol: none

A boot read the stored settings of some ten namespaces one after another, and the active metadata rows of some fifteen types, most of them twice because both spellings of a type were asked in turn. Each was a round trip that the first visitor of an idle hosted environment waited for. From `kernel:ready` until the server listens, one read of each table now answers them all. Any write to those tables, here or announced by another replica, is in the next answer. Outside a boot nothing changes. A deployment with more than 1,000 stored settings rows still reads them by namespace.

New at the entry of `@objectstack/core`: `armBootReadMemo`, `readOncePerBoot`, `isBootReadMemoOn` and `dropBootReadMemo`, for a plugin whose boot asks the same rows many times. `@objectstack/service-settings` `bindEngine` takes an optional `bootRows`.
