---
'@objectstack/objectql': patch
---

fix(objectql): an app of several packages from the marketplace installs again, and loads after an upgrade

Clause-②: no
Metadata-protocol: none

An installed app is data at rest: what a release retires is converted when the app installs and each time it loads, inside the range the app declares. The marketplace serves an app of several packages with that range on each package and none on the app around them. The engine read the app's range only, found none, and converted nothing, so the retired keys were then refused: HotCRM 7.1.0 could not be installed, and an installed one was not loaded after the upgrade.

The engine now converts such an app package by package, each inside its own range:

- A key retired before a package was built is still refused in that package, whatever the packages beside it declare.
- A package that declares no range is not converted, as when it registers on its own. An app built in code that declares none is handed on as it is.
- An app that declares a range itself is converted as before, with that range for all its packages.

The stored copy of the app is not rewritten. No action is needed: an app that was installed before the upgrade loads at the next start.
