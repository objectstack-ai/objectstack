---
'@objectstack/spec': minor
'@objectstack/runtime': patch
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
'@object-ui/plugin-detail': patch
'@object-ui/console': patch
---

fix(i18n): a package written in another language than the deployment is read by its own language

Clause-②: yes (widening)
Metadata-protocol: added

In a deployment written in Chinese, a package that declares its text is Japanese (`i18n: { defaultLocale: 'ja' }`) and ships only an English translation showed its Japanese text to a Chinese reader, and its English text to a Japanese one. The reader was compared with the language of the deployment.

`itemTranslateOptions` (`@objectstack/spec/system`) now compares the reader with the language the package that owns the item declares, and with the deployment's when the i18n service cannot say what a package declared. So that Chinese reader gets the English translation and the Japanese reader the text as written. Object, field, option, view, app, flow, hook and action texts follow it, as do the labels named in notifications, approvals, e-mails and refusals. A translation in the reader's own language still answers first. A package written in the deployment's language and a package that declares none are read as before.

The language is that of the package that owns the item, for every text in it. A field another package adds or patches, and a text a `.custom` package overrides, are compared with the owner's language too, also when the package that wrote them declares another one.

The Console's flow labels follow the same rule. `GET /api/v1/i18n/locales` gains an optional `flowSourceLocales`: the language of each flow of `fallbackFlows` whose package is written in another one than `sourceLocale`, by flow name. It is absent when there is none, and says nothing about a flow outside `fallbackFlows`. `sourceLocale` is unchanged. `flowsResolveOptions` (`@object-ui/i18n`) takes the flow's name as an optional third argument: pass it, and the options carry that flow's language. The fallback language is still fetched only when a flow on the page reads it.
