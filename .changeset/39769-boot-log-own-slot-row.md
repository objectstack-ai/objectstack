---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
---

fix(metadata-protocol, objectql): the boot log no longer says a stored row its own package serves is unserved, or names another package as the one it shadows

Clause-②: no
Metadata-protocol: none

A stored row bound to a package that ships its name, on a type whose rows take their package's own slot (a webhook, a tool, and the other per-package store types except a flow), is served there: the reads naming that package answer it. At boot two lines misreported such a row.

- The sealed-overlay census (`metadata_sealed_overlay_unserved`) named it with "No read serves them". It now names a row only when no read serves it. A row bound to its own package is named only if the registry did not take it.
- The registry's `[Registry] Collision` line named the first package to register the name as the one the row shadows, and said every read serves the row. Under two holders of the name, a row bound to the second holder was reported against the first. The line now names the row's own package, and says that a read of the name in that package serves the row, while another package shipping the name keeps serving its own.

The cold-boot bare-name warning also reads more exactly: for a function clash, it is the package that installs, and its owner group's functions and hooks stay unbound in this process.

What each read serves is unchanged.
