---
'create-objectstack': patch
---

feat(create-objectstack): a new project starts in all 11 platform languages, with a translation file per language

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who creates a project with `npm create objectstack` and works, or ships to users, in a language other than English.

- **`src/translations/` holds one file per platform language** — `en`, `zh-Hans`, `zh-Hant`, `es`, `ar`, `fr`, `pt-BR`, `ru`, `de`, `ja`, `ko` — and `objectstack.config.ts` lists them in `i18n.supportedLocales`, written out, so the Console's language menu offers all eleven. The companies, contacts and help articles are translated as in the platform's Starter app; a fresh project passes `objectstack i18n check --strict` at 100% in every language.
- **`pnpm i18n:check`** (`objectstack i18n check --strict`) is a new package script, the release-time check for labels a language still lacks; `objectstack generate` writes English only. It is not added to the project's CI. The README's new "Languages" section says how to ship fewer languages.
- **Scaffolding moves the translations with the project's identity**: an unquoted key under the template's namespace (`blank_company:`) moves to the project's namespace like a quoted name does, and the package entry (`packages: { 'com.example.blank': { name } }`) takes the project's package id and name. Scaffolding fails loudly if either is left behind.
