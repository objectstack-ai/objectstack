---
'@objectstack/runtime': patch
---

fix(runtime): the `os dev` hot-reload seeder judges `OS_SEED_LOCALE` against the whole app, as the boot does

Clause-②: yes (widening) — @objectstack/runtime now exports the type ResolvedBootSeedLocale, which the exported describeSeedLocale already accepted; nothing is removed or renamed
Metadata-protocol: none

With `OS_SEED_LOCALE` set, the boot seed refuses only when no dataset of the app names the tag. The `os dev` seeder for objects added while it runs judged the tag against the new objects' datasets alone, so a new object whose only dataset is a `fallback: true` set was skipped with "named by no seed dataset", although a fresh boot of the same app loads it as the fallback. The hot-reload seeder now judges the whole reparsed app and still loads only the new objects' datasets.
