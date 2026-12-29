---
'@objectstack/cli': patch
---

feat(cli): a `handler` of an action or a job may bundle to 192 KB

Clause-②: yes (widening)
Metadata-protocol: none

The build refused an action or a job whose `handler` bundles to more than 128 KB. The limit is now 192 KB, so an action that does several things in one transaction does not have to be split. A bundle over it is refused in the same words, with its largest files. `os validate`, `os lint`, `os dev` and `os serve` judge it the same way.

A hook keeps its limit of 32 KB and the remark above 8 KB, because it runs for every record. No app has to change.
