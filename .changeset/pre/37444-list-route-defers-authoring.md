---
'@object-ui/app-shell': patch
'@objectstack/console': patch
---

perf(app-shell): an object list stops loading the package ask, the view settings panel and the create-view dialog before its first screen

Clause-②: no
Metadata-protocol: none

An object list page fetched about 183 KB (brotli) of authoring code before its first screen, though it only needs that code when someone opens it. Three pieces did this. The "pick or create a package" ask that a view create may open was drawn closed on every list, and it brought in the package page's create dialog, its form and the Studio strings. The view settings panel and the create-view dialog were also drawn closed on every list. Now each one loads the first time it is opened, and after that it stays mounted, so closing it works as before. When a view create is refused, the reason loads with the refusal, and its toast shows once those strings arrive.

Nothing a user sees or saves changes, apart from a short wait the first time one of these opens. Nothing to migrate.
