---
'@objectstack/core': patch
'@objectstack/service-i18n': patch
'@objectstack/spec': patch
'@objectstack/skills': patch
---

fix(i18n): a `zh-CN` reader gets a package's `zh-Hans` translations — one bundle per language

Clause-②: no
Metadata-protocol: none

Who sees it: every Chinese (or Japanese, Spanish …) workspace running a package whose translations are written under the platform locale table's tag (`zh-Hans`, `ja`, `es`), which is what the rule asks for: `zh-Hans` is the write tag, `zh-CN` a read alias. The Starter is one.

- **Before:** the i18n providers held each code as its own bundle. The platform plugins push `zh-CN`, a package ships `zh-Hans`, and the console asks `GET /api/v1/i18n/translations/zh-CN`, so it got the platform's strings and none of the package's: the Starter showed Companies / Company Name in a 简体中文 workspace. A package copy installed unmanaged (its translations stored as `translation` rows) was hit the same way. `GET /api/v1/i18n/locales` listed one language under two codes (`zh-CN` beside `zh-Hans`, `ja-JP` beside `ja`).
- **Now:** `FileI18nAdapter` and the kernel's in-memory provider hold a bundle under the table tag of its code (`platformLocaleTagOf`), static and authored layers alike, and read every request the same way. `zh-CN`, `zh`, `zh-Hans` and `zh-Hans-CN` read one merged bundle; `t()` answers the same. A code the table does not know (`fr-CA`, `th`) keeps its own bundle.
- `GET /api/v1/i18n/locales` (`toLocaleDescriptors`) lists one entry per language, by its table tag; `isDefault` marks the default's language. The descriptor shape is unchanged; a code a client sends is still accepted in any spelling the table reads.
- `II18nService.getLocales()` on the in-repo providers reports loaded locales by table tag (`zh-Hans`, `ja`, `es`); a declared `i18n.supportedLocales` is still reported as written.
- The `objectstack-i18n` skill teaches the table tag as the write tag.
