---
'@objectstack/runtime': patch
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(packages): Installed Apps shows a published package before the restart that loads it

Clause-②: yes (widening)
Metadata-protocol: none

- `GET /packages/summary` serves the same packages as `GET /packages`. It left out a package that `POST /packages/publish` stored and the running server had not loaded, so Setup → Installed Apps did not show it until the next restart. The list now shows it as waiting for a restart, or as refused with the server's reason.
- Opening such a package in App Studio says that it waits for a restart, or was refused, instead of "Package not found".
- Uninstalling an app whose `.custom` package holds changes is refused with a `409`. When the server has not loaded that `.custom` package, the refusal no longer sends you to an export that answers `404`: it says to restart the server first, or, for one the server refused to load, to publish a version it can load.
- `@object-ui/i18n`: the `studio` language pack has eight new keys: `engine.packages.notLoaded.waiting`, `engine.packages.notLoaded.refused`, `engine.packages.notLoaded.waitingDetail`, `engine.packages.notLoaded.refusedDetail`, `engine.packages.notLoaded.reason`, `engine.studio.notLoaded.waiting`, `engine.studio.notLoaded.refused` and `engine.studio.notLoaded.openInSetup`.
