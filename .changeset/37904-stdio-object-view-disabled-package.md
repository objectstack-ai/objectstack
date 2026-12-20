---
'@objectstack/mcp': patch
---

fix(mcp): a disabled package's objects are no longer listed or described over stdio on a host with no protocol service

Clause-②: no
Metadata-protocol: none

On a host that registers no `protocol` service, the stdio transport's `list_objects` and `describe_object` tools and the `objectstack://objects` resources read the metadata service's copy of each object, which cannot say its package is disabled. After an admin disabled a package, an AI client connected over stdio there still listed and described that package's objects, then had every query on them refused `404 OBJECT_PACKAGE_DISABLED`.

That view now asks the same question the data calls ask (the engine registry's disabled-package check), so a disabled package's objects are absent from both tools and both resources on every host, and come back when the package is re-enabled. A host with a protocol service already left them out of its merged listing and is unchanged.
