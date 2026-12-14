---
'create-objectstack': patch
---

fix(create-objectstack): the generated project's language comments describe the menu the Console really shows

Clause-②: no
Metadata-protocol: none

A project made by `npm create objectstack` said, in `objectstack.config.ts` and in `src/translations/index.ts`, that the Console's language menu offers only the languages listed in `i18n.supportedLocales`. It does not: the menu offers every platform language. The listed ones are the app's own languages, the ones its translations cover; pick any other and the Console's own text follows it while the app's content shows in `defaultLocale`, and the menu marks that language `*`. Both comments now say so. Only comments change; the generated code and its behaviour are the same. Existing projects need nothing.
