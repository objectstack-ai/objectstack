---
'@objectstack/runtime': patch
---

fix(runtime): the dispatcher's by-name object read on an unscoped kernel serves the same diagnostics, lock envelope and read advisories as REST

Clause-②: no
Metadata-protocol: none

`GET /meta/object/NAME` on the runtime dispatcher (the `/meta` answer on a host that mounts only the catch-all) now asks the metadata protocol's served by-name read (`getMetaItem`) first on every kernel, the read `RestServer`'s plain read makes. On a kernel whose protocol names no environment it used to read the in-memory schema registry first, so the object it served carried no `_diagnostics` verdict, a different lock envelope, and none of a host read advisor's advisories (`IMetadataReadAdvisor`), while REST served all three for the same object and the same caller's locales.

The unscoped dispatcher door's object answer now carries the same diagnostics and lock envelope as REST, and an advisor that lists `object` is asked on both transports with the caller's user-text locales. The registry still answers when the protocol misses the name or the host's protocol has no `getMetaItem`, as before, and its bare schema is served without diagnostics or advisories. Nothing an author can write changes.
