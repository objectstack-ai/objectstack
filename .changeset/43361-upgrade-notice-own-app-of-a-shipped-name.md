---
'@objectstack/plugin-security': patch
---

fix(plugin-security): the upgrade notice reports a moved navigation entry once, and only when it lost its group in the app it was added to

Clause-②: no
Metadata-protocol: none

When an environment has its own app with the same name as a shipped app, and another package adds navigation entries to the shipped app, the notice sent to administrators after an upgrade could be wrong in two ways. It listed the same moved entry twice. It also said that an entry's group no longer exists when only the environment's own app lacked that group and the shipped app still had it.

The notice now looks at the app the entry was added to: the app of that name in the adding package itself or in the packages it declares as dependencies, otherwise the app of that name that a package ships. An app of the same name in another package no longer adds a line or changes the count. If two installed packages ship an app of that name and the adding package declares neither as a dependency, the entry was added to both apps, and one line is listed when either of them has no such group.

Where entries appear in the navigation does not change.
