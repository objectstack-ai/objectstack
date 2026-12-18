---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: after an app is uninstalled, a kept view's lists and forms under names the app shipped, and a customization an app lent its envelope only later, read at once as after a restart

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authored key, schema or stored row changes: the uninstall heal lays the kept rows into the registry again in the uninstalling process, so each answers what the next restart already answered, and there is nothing for the ledger to convert -->

**BREAKING** for a reader of an uninstalled app's item in the process that uninstalled it, shipped as `patch`: no key an author writes changes (`Metadata-protocol: none`), and nothing stored is changed. It completes this release's fix for an uninstalled app's kept customizations, under the same rule: the process that uninstalls an app answers what the next restart answers.

FROM, until the next restart: in a view the administrator kept (a stored view container of the same name as one the app shipped), the default list, the form and every named list or form under a name the app itself shipped still named the gone app: the read by name and the list showed the app's package, the layered read showed the row as the app's shipped document, and the environment address and the read naming the gone app answered it as the app's item. TO, at once: each answers as after a restart: an item of no package, or, under a list name another installed app also ships, that app's item; where the kept view is bound to the app by its own `package_id` column and no other installed app ships a view of its name, still bound to it, without the app's envelope. Where a view stored under one of those list names is bound to another app uninstalled earlier in the same process, the name drops the gone app's envelope at once, and which of the two stored views it answers, as a restart does, can wait for the next list read of views. A reinstall in the same process makes them the app's again, as a restart with the app installed does.

Not moved: a kept view bound to the app by its own `package_id` column, whose view name another installed app also ships. Its default list, its form and its named lists and forms, each under a name only the gone app shipped, still show as the gone app's until the next restart (#42032).

FROM: a dashboard, report or email template saved without a package that the process first listed wearing no app's envelope (its one app was disabled then, or two apps shipping the name were installed) was not handed back at an uninstall. Where an app lent it its envelope only later (its one app was enabled afterwards, or, with that app still disabled, a second app shipping the name was installed), that app's uninstall left that app's envelope on it until the next restart. Where two apps were installed, one's uninstall left it an item of no package, where a restart lends it the other app's envelope, until the next list read of the type. The same held, for an email template, after a row of the same name bound to one of the apps was deleted, again until the next list read of the type. TO, at once: the item answers as after a restart.

The fix for a caller that read the gone app's customization through `?package=APP`: read it with no package, or through `_env`.
