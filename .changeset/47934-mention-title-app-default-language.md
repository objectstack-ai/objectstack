---
'@objectstack/plugin-audit': patch
---

fix(plugin-audit): an @mention or reply notification is titled in the app's own language when nobody set one

Clause-②: no
Metadata-protocol: none

In an app that declares `i18n.defaultLocale: 'zh-CN'`, where nobody saved a language under Localization, the
notification a person got for a mention in a comment, or for a reply to their comment, was titled in English: the
writer took the platform's `en-US` placeholder for the organization's choice. The title is now in the organization's
language: the Localization setting when somebody set it (a saved `en-US` included), else the app's declared default.
An app that declares no default reads as before, and a host's own `getLocale` resolver is still asked first.
