---
"@objectstack/spec": minor
"@objectstack/lint": minor
"@objectstack/cli": minor
"@object-ui/i18n": minor
"@object-ui/app-shell": minor
---

Clause-②: yes
Metadata-protocol: added

A translation bundle can now translate a shared picklist's description: `picklists.NAME.description`, beside `label` and `options`. Before, the picklist node accepted only `label` and `options`, so a bundle carrying `description` was refused and the list's description stayed in the package's source language for every reader.

- `@objectstack/spec`: the bundle schema accepts `picklists.NAME.description` (a string). `translatePicklist` applies it to the served picklist the way it applies `label`, along the locale chain, and a locale without it keeps the source description.
- `@objectstack/lint`: the translation walk records `picklists.NAME.description`, seeded from the list's authored `description`, so `os i18n extract` scaffolds it, `os i18n check` counts it, and Studio's translation table lists it. A list with no description scaffolds no row.
- `@object-ui/i18n`: `useObjectLabel()` gains `picklistDescription(picklistName, fallback)`, which reads `picklists.NAME.description` across the language chain and every app namespace.
- `@object-ui/app-shell`: Studio's picklist page draws the reader's translated description beside the source description, as it does for the label. Nothing is drawn where the bundle has no translation or it equals the source.
