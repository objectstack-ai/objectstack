---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

fix(core): a request that sends no language is answered in the app's default language, not in English

Clause-②: no
Metadata-protocol: none

When a request sends no `Accept-Language` and nobody set a language in the Localization setting, its language is now the app's declared `i18n.defaultLocale`. It was the setting's built-in `en-US`, so an app with `defaultLocale: 'zh-CN'` answered an API client's refused action in English beside texts in Chinese. Refusals, texts marked `locale: 'caller'`, validation messages and translated option labels now follow the app's default for such a request, over REST, over MCP, and for an AI client connected over stdio. A flow such a request starts keeps that language.

Nothing changes for a request that sends `Accept-Language`, for an organization with a language set in Localization, for a deployment that sets `OS_LOCALIZATION_LOCALE`, or for an app that declares no default language or declares `en`: those read as before. To keep English for API clients of an app with another default, send `Accept-Language: en`.
