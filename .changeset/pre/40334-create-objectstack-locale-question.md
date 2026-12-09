---
'create-objectstack': patch
---

feat(create-objectstack): a new project asks which languages it uses, and generates only those

Clause-②: no
Metadata-protocol: none

Who sees it: someone running `npm create objectstack`.

- **Before:** every new project carried all eleven platform languages with English as the default, so an owner who adds a field maintained ten translations or deleted languages by hand.
- **Now:** on a terminal the scaffolder asks which languages the project uses, suggesting the system language; only those translation files are generated, `i18n.supportedLocales` lists them and the first is `i18n.defaultLocale`. When the default is not English, `i18n.sourceLocale: 'en'` records that the objects' own labels are written in English. `--locale zh-Hans,en` answers without asking, and `--locale all` keeps every language.
- **Unchanged:** a run that is not on a terminal (a script, CI, a pipe) and passes no `--locale` gets every language with English as the default, as before.
