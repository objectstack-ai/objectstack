---
'@objectstack/objectql': patch
---

fix(objectql): after an app is uninstalled, an old customization of one of its items reads as your own item at once, not after a restart

Clause-②: no (narrowing)
Metadata-protocol: none

A customization saved without a package before 18.3, and never moved into the app's customization package, is kept when the app is uninstalled: it stays in the environment as an item of no package, editable, and a reinstall makes it the app's customization again. Until now, after a marketplace uninstall it went on naming the uninstalled app until the next restart: it was listed under that app, its layered read showed it as the app's shipped document, its environment address (`/meta/TYPE/_env/NAME`) answered 409, and a read naming the gone app (`?package=APP`) answered 200. It now answers at once what it answered after the restart: no package, `_env` 200, and the read naming the gone app 409, as for any item that app does not hold. Nothing stored is changed. A caller that read the gone app's customization through `?package=APP` reads it with no package, or through `_env`.

<!-- adr-0087: not-required (no-migration-prescription) no authored key, schema or stored row changes: the uninstalled package's envelope leaves an in-memory registry entry the uninstall already keeps, so the answer is the one the next restart already gave, and there is nothing for the ledger to convert -->
