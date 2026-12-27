---
'@objectstack/spec': patch
'@objectstack/lint': patch
---

fix(spec,lint): the names of an app's areas and the menu entries inside them are translated, and `os i18n check` reports the missing ones

Clause-②: no
Metadata-protocol: none

An app that splits its menu in `areas` was served with the area names and every entry inside them in the source language, although its bundle carried their text and the reference check accepted the keys. They now read `apps.<app>.navigation.<id>`, the area by its own `id`, by the same rules as entries of the app's `navigation`, the kept text of a `.custom` package included.

`os i18n check` and `os lint` now expect those labels too. An app with areas that never translated them gets new missing-translation findings; add the ids to the app's `navigation` map in each language.
