---
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

perf(i18n, console)!: the strings of the Connector credentials and Recycle bin pages load on demand, off the English pack every page load pays for

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-interface-only ui/packages/i18n/src/locales/en.ts#TranslationKeys) the key type of the console's own translation catalogue: no Zod schema, no spec declaration and no stored metadata reads it, so the compiler is the channel that reaches every caller -->

Two groups left the language packs (all eleven) for the lazy namespace `@object-ui/i18n/namespaces/settings-pages`, which already held eight: `connectorCredentials.*` (Setup's Connector credentials page, and the credential step after a marketplace install) and `recycleBin.page.*` (Setup's Recycle bin page). They are fetched when one of those pages opens, or when an installed package has a credential to ask for. Each shows a skeleton until its strings are in, never English in a translated console nor a raw key, and says so with a Try again when they cannot be fetched. `recycleBin.refusal.*`, why a restore was refused, stays in the packs.

Every string is still in every language and no text changed: `@object-ui/i18n/locales` (the all-packs door) hands out each language complete.

**BREAKING** (`@object-ui/i18n`, TypeScript and the pack modules): the package entry's `en`, the exported `TranslationKeys` (`typeof en`) and the pack modules `@object-ui/i18n/locales/<code>` no longer hold `connectorCredentials` or `recycleBin.page`. A `t()` call that names one of their keys still compiles, since its key is a `string`. A component outside those surfaces that reads one calls `useSettingsPagesNamespace()` (from `@object-ui/i18n/namespaces/settings-pages`) and renders it once the answer is `ready`; code that reads the catalogue objects directly imports the language from `@object-ui/i18n/locales` instead (`builtInLocales`, or one by name, such as `en`), where each is complete.
