---
'@objectstack/example-starter': patch
---

feat(example-starter): the Starter ships all 11 platform locales, one translation file per locale, and writes Simplified Chinese as `zh-Hans`

Clause-②: no
Metadata-protocol: none

Who sees it: an organization that installs the Starter from the marketplace and works in a language other than English or Simplified Chinese.

- **`supportedLocales` lists every platform locale**, written out: `en`, `zh-Hans`, `zh-Hant`, `es`, `ar`, `fr`, `pt-BR`, `ru`, `de`, `ja`, `ko`. The Console's language menu offers only the locales an app lists, so all eleven now appear for the Starter.
- **Simplified Chinese moves from `zh-CN` to `zh-Hans`**, the platform's write tag; `zh-CN` stays readable as an alias of it. The Chinese text is unchanged.
- **`src/translations/` holds one file per locale** (`en.translation.ts`, `zh-Hans.translation.ts`, …) and `index.ts` puts them into one bundle. The nine new languages are AI-written from the English source; `zh-Hant` is derived from `zh-Hans`.
- `os i18n check --strict` reads 100% for all eleven locales (95 keys each).
