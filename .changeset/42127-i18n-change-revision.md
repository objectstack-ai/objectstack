---
'@objectstack/service-i18n': patch
'@objectstack/core': patch
---

feat(i18n): both translation engines count their own changes (ADR-0156 D2)

Clause-②: yes (widening)
Metadata-protocol: none

Widened published surface (additive, no metadata-protocol change, so every bump stays `patch`): `FileI18nAdapter` in `@objectstack/service-i18n` and the object `createMemoryI18n()` returns in `@objectstack/core` each gain a read-only `revision` number, and `@objectstack/core` now exports `MEMORY_I18N_METHOD_KINDS` and the type `MemoryI18nMethodName`.

`revision` moves on every call to a method that can change what the engine answers: `loadTranslations`, `replacePackageTranslations` (an empty withdraw included), `replaceAuthoredTranslations`, `setSupportedLocales`, `setDefaultLocale`, `setSourceLocale` and, on the in-memory engine, `setFallbackLocale`. A call that leaves every answer equal moves it too. Compare it, never interpret it; it is in-process and never sent on the wire. It is not part of `II18nService`: a reader checks for a number and, with none, does not cache.

Nothing reads it yet, and no translation answer changes. It is the change counter a later cache of the metadata doors keys on. Each engine's methods are classified read or write in a closed table, so a new method does not type-check until someone says which kind it is.

What the counter cannot see: an in-place edit of a translation tree `getTranslations` handed out, or a later edit of a bundle object passed to `loadTranslations` or `replacePackageTranslations`. Both are held by reference. Do not edit what you hand in or get back.
