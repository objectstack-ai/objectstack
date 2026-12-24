---
'@objectstack/spec': minor
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(i18n): a Traditional Chinese reader of a Simplified Chinese app reads the Chinese text, not the English translation

Clause-②: yes
Metadata-protocol: semantic

An app that declares its text is written in Simplified Chinese and has an English translation showed English to a `zh-TW` or `zh-HK` reader, because the fallback language was looked up before the text the author wrote.

The declared source language (`i18n.sourceLocale`, else `i18n.defaultLocale`) now also answers readers of the same language in another script or region: `zh-TW` for `zh-CN`, `fr-CA` for `fr`, `pt-PT` for `pt-BR`, `en-GB` for `en`. They read, in order:

1. their own language's translation (a `zh-TW` or `zh-Hant` bundle still wins),
2. the declared fallback, only when it is that same language,
3. the text as the author wrote it.

Nothing is converted between scripts: ship a `zh-Hant` bundle to serve Traditional Chinese text. A reader of another language still reads the declared fallback before the authored text. A text the author left empty stays empty for these readers, as it already does for a reader of the source language itself.

The sentences of flows, hooks and actions follow the same rule. A reader of the source language itself also gets them as written now: before, a sentence with no translation in that language was answered in the fallback language.
