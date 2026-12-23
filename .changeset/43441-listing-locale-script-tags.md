---
'@objectstack/spec': minor
---

fix(spec): a marketplace listing can be translated under `zh-Hans` and `zh-Hant`

Clause-②: yes (widening)
Metadata-protocol: added

The keys of a listing's `translations` now accept every language tag of the platform, so Simplified and Traditional Chinese text can be written under `zh-Hans` and `zh-Hant`, the same tags an app's own translations use. Before, `PackageLocaleSchema` refused those two keys and took only a language (`zh`) or a language and region (`zh-CN`, `zh-TW`).

Every key accepted before is still accepted. Other script spellings, such as `zh-Latn` or `zh-Hant-TW`, are still refused, and the message now names the forms that work. Nothing to migrate.
