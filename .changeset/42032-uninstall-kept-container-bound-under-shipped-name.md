---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: after an app is uninstalled, a kept view bound to it under a view name another installed app ships reads at once as after a restart

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authored key, schema or stored row changes: the uninstall heal lays the kept rows into the registry again in the uninstalling process, so each answers what the next restart already answered, and there is nothing for the ledger to convert -->

**BREAKING** for a reader of an uninstalled app's item in the process that uninstalled it, shipped as `patch`: no key an author writes changes (`Metadata-protocol: none`), and nothing stored is changed. It follows the same rule as this release's other fixes for an uninstalled app's kept customizations: the process that uninstalls an app answers what the next restart answers.

FROM, until the next restart: an administrator uninstalled an app whose kept view (a stored view container bound to the app by its own `package_id` column) shares its name with a view another installed app ships. The kept view's default list, its form and each named list or form under a name only the gone app shipped still showed as the gone app's: the read by name and the list named the app's package, and the layered read showed the row as the app's shipped document. TO, at once: each answers as after a restart, still bound to the app, without the app's envelope. A list name the other app ships stays that app's item, as before. A reinstall in the same process makes them the app's again, as a restart with both apps installed does.

FROM, until the next list read of views: beside a kept view of an app, a view stored under one of the app's list names, bound to another app that does not ship that name now (one never installed, or one installed without it), was answered by the kept view's list once the app was uninstalled, where a restart answers the stored view when the kept view was stored first. And after the app was uninstalled and installed again in the same process, a view stored under one of its list names after the kept view was answered by the kept view's list, where a restart with the app installed answers the stored view. TO, at once: each name answers as after a restart.
