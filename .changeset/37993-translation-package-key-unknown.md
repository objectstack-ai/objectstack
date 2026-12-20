---
'@objectstack/lint': patch
---

feat(lint): a translation bundle's `packages` key that names no package of the stack is reported

Clause-②: yes (widening)
Metadata-protocol: none

A translation bundle's `packages.ID.name` / `.description` rows translate a package's display name in Setup's package list and Studio's package switcher, looked up by the package's `manifest.id`. A well-formed id that names no package (a misspelt id, a renamed package, a row copied from another app) used to pass every check while the package kept its source-locale name. `validateTranslationReferences` now reports such a key as `translation-package-key-unknown`, a **warning** from `os validate`, `os lint` and `os compile`, naming the key, the locale and the closest declared id when there is one.

- A key resolves when it is the stack's own `manifest.id` or the `manifest.id` of a package composed into the same artifact (`packages[]`).
- A key under `com.objectstack.` names one of the platform's own packages, which Setup lists and translates by the same key, so it is never reported.
- A warning rather than an error: the served translation document merges every installed package's rows, so a row for a package installed beside the stack is read, and the validator cannot tell it from a typo. The fix line keeps that case open.
- Not judged on a stack that declares no package id, nor on a `translation` item saved through the metadata API, whose snapshot carries no manifest.

A stack whose keys all match sees no new output. By default nothing is refused that was admitted before: the finding is a warning and the run still exits 0. Under `os validate --strict` and `os lint --strict` a warning fails the run (exit 1), so a stack with a mismatched or side-installed `packages` key (an `app.objectstack.*` id included), which passed those commands before, now fails them until the key is renamed to a known manifest id or dropped.
