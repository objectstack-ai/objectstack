---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: after an app is uninstalled, an old customization of one of its items reads at once as it reads after a restart

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authored key, schema or stored row changes: the hydrator lays the uninstalled app's kept rows into the registry again in the uninstalling process, so each answers what the next restart already answered, and there is nothing for the ledger to convert -->

**BREAKING** for a reader of an uninstalled app's item in the process that uninstalled it, shipped as `patch`: no key an author writes changes (`Metadata-protocol: none`). A stored `view`, `dashboard`, `report`, `translation` or `email_template` row of a name the app shipped is kept when the app is uninstalled. Until now it went on reading as the app's own item in that process until the next restart, because the registry entry the read-side hydrator laid in wore the app's envelope and the uninstall left it on. Now the uninstall hands each such row back to the hydrator, which lays it in for the packages installed now, as a restart does.

FROM, until the next restart: a customization saved without a package before 18.3, and never moved into the app's customization package, was listed under the gone app, its layered read showed it as the app's shipped document, its environment address (`/meta/TYPE/_env/NAME`) answered `409`, and a read naming the gone app (`?package=APP`) answered `200`. TO, at once: no package (or, where another installed app ships the same name, that app's item, as after a restart), `_env` `200`, and the read naming the gone app `409`, as for any item that app does not hold. A row bound to the app by its own `package_id` column keeps that binding and drops only the app's envelope, as after a restart; where another installed app ships the same name, a dashboard, report or view so bound leaves the name to that app's own item, as a restart does. A translation so bound wears that other app's envelope instead, as after a restart. A reinstall in the same process makes the rows the app's again, as a restart with the app installed does. Nothing stored is changed.

Not moved: in a kept view container, a list or form under a name the app itself shipped (the container's default list, one of the app's own named lists) still names the gone app until the next restart (#41033). The container itself and a list the administrator added under a name of their own read as after a restart.

Not moved: a package-less dashboard, report or email template that the process first listed wearing no app's envelope is not handed back at an uninstall (#41033). Where an app lent it its envelope only later (its one app was disabled at that first list and is enabled afterwards, or, with that app disabled, a second app shipping the name is installed), that app's uninstall leaves the envelope on until the next restart; a list read of the type between the lending and the uninstall closes it. Where two apps shipping the name were both installed at that first list, one's uninstall leaves the row an item of no package, where a restart lends it the other app's envelope; the next list read of the type closes it.

The fix for a caller that read the gone app's customization through `?package=APP`: read it with no package, or through `_env`.
