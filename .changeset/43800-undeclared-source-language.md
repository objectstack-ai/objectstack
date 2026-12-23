---
'@objectstack/spec': minor
'@objectstack/core': patch
'@objectstack/service-i18n': patch
'@objectstack/runtime': patch
'@objectstack/rest': patch
'@objectstack/objectql': patch
'@objectstack/types': patch
'@objectstack/cloud-connection': patch
'@objectstack/plugin-approvals': patch
'@objectstack/plugin-audit': patch
'@objectstack/plugin-email': patch
'@objectstack/plugin-security': patch
'@objectstack/service-analytics': patch
'@objectstack/service-automation': patch
'@objectstack/service-messaging': patch
'@objectstack/service-settings': patch
'@objectstack/service-storage': patch
'@object-ui/i18n': patch
'@object-ui/console': patch
---

fix(i18n): one English translation no longer turns an app written in another language English for its own readers

Clause-②: yes (widening)
Metadata-protocol: semantic

An app whose text is written in Chinese, and that never said so, showed English to its Chinese readers as soon as somebody added one English translation: a text with no Chinese translation was looked up in the deployment's fallback language before the text the author wrote.

The languages a label is looked up in now depend on what the package that owns it declared:

- **The package has no `i18n` block of its own.** Its labels read in the reader's own language, else as the author wrote them. Another app's `i18n`, or the fallback language the deployment assumes, no longer counts for it. An item that belongs to no package reads the same way.
- **The package declares `i18n`.** Nothing changes: the reader's language, then the deployment's fallback, then the authored text.

This holds everywhere a label is read: `GET /api/v1/meta/...`, write refusals, notifications, emails, approvals, activity summaries, analytics labels, upload and share pages, and the sentences of flows, hooks and actions.

**What else changes for a package without `i18n`:** a reader whose language has no translation now sees the authored text where the English translation used to answer, so a Japanese reader of that Chinese app reads Chinese. To keep the fallback, declare the language the app is written in: `i18n: { defaultLocale: 'zh-CN', supportedLocales: ['zh-CN', 'en'], fallbackLocale: 'en' }` in `objectstack.config.ts`. List every language you translate into: only the listed ones are offered. The platform's own packages declare none and are written in English, so their object labels answer English, not the deployment's fallback, to a reader whose language they do not ship.

In the console, switching the interface language without a reload now shows the same labels as after a reload. Before, column headers and options could stay in the language used earlier in the page.

New for code that reads labels: `II18nService.getPackageSourceLocale` and `setPackageSourceLocale` (optional; a provider without them keeps the old lookup), `itemTranslateOptions` and its companions in `@objectstack/spec/system`, `recordPackageSourceLocales` in `@objectstack/core`, and the optional `fallbackFlows` in the answer of `GET /api/v1/i18n/locales`.
