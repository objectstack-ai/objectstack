---
'@objectstack/plugin-security': patch
---

perf(plugin-security): the first authenticated request after boot no longer looks up the anchor and baseline permission-set names on disk

Clause-②: no
Metadata-protocol: none

The security plugin now asks its permission-set catalog about the names every human request asks about (the `everyone` anchor, the built-in position names such as `org_member`, and the baseline sets such as `member_default` and `external_default`) once, when the kernel is ready. A metadata loader that reads files remembers what it found for a name only after its first look, and that first look waits on the disk once per file extension; it used to happen inside the first request's permission check. Which permission sets a caller gets is unchanged. A position name your stack declares itself is still looked up by the first request that holds it. If the boot-time lookup cannot complete, it is logged at `debug` and the first request looks the names up as before.
