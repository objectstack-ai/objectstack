---
'@objectstack/objectql': patch
---

fix(objectql): an uninstalled package's own stored rows leave the running registry with it

Clause-②: no
Metadata-protocol: none

When two packages hold an item of the same name, one shipping it in code and the other keeping its own stored row of it, uninstalling the second package now takes that row out of the running process at once. Before, the row stayed in the registry until the next restart: the uninstalled package still counted as a holder of the name, so the read naming no package could refuse by naming it, and the other package's address or list could serve the uninstalled package's row.

`unregisterItemsByPackage` (which `uninstallPackage` and `MetadataFacade.unregisterPackage` both run) now also removes the package's own stored-row slots, beside its code items. Nothing else changes: a package-less row (the environment's own customization, ADR-0005) and another package's rows stay, and a stored row in the bare slot is still left as it is, whatever package it names.
