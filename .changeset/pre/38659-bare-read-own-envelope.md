---
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
---

fix(metadata-protocol): the bare doc read of the environment's own entry carries the environment's envelope, never a package holder's

Clause-②: no
Metadata-protocol: none

A doc read that names no package (`GET /api/v1/meta/doc/NAME`, and the in-process `getMetaItem` with no `packageId`) answers the environment's own doc entry when one or more enabled packages ship the same name. It served that entry's content under the first registered holder's envelope: `item._packageId` and `item._packageVersion` that holder's, `_provenance: 'package'`, and the read envelope's `packageId`, `packageVersion` and `provenance` likewise. A client trusting the envelope read the environment's item as that package's, and with two holders the package it named followed registration order.

FROM the entry under the first registered holder's envelope, TO the entry under its own: no `_packageId` or `_packageVersion`, its own `_provenance` (`org` for a stored row the environment saved), and no `packageId` on the envelope. The lock is unchanged: it is still the write doors' answer at that address, and a save naming no package is still refused while a holder ships the name, so the envelope still reports `lock: full`. `?package=PACKAGE` still reads that package's doc under that package's envelope. `/layers` and `/published` carried no package envelope and are unchanged.

The fix for a caller that read the holder's id from the bare read: name the package (`?package=PACKAGE`, or `packageId` in process). The `os migrate meta --from 18` entry `doc-bare-read-environment-entry-first` no longer lists this as a known deviation.
