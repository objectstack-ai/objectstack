---
'@object-ui/i18n': patch
'@object-ui/fields': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

perf(i18n, console)!: the words of importing users and of what each capability permits load on demand, off the English pack every page load pays for

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-interface-only ui/packages/i18n/src/locales/en.ts#TranslationKeys) the key type of the console's own translation catalogue: no Zod schema, no spec declaration and no stored metadata reads it, so the compiler is the channel that reaches every caller -->

Two groups left the language packs (all eleven). `console.identityImport.*`, what importing users adds to the import wizard, joined `grid.import.*` in the wizard's own lazy namespace, `@object-ui/i18n/namespaces/grid-import`. `capability.description.*`, what each platform capability permits, is the new `@object-ui/i18n/namespaces/capability-words`. The permission set editor's system functions tab shows a skeleton until its descriptions are in, and says so with a Try again when they cannot be fetched. The capability picker's hover text is the registry's English until then.

Every string is still in every language and no text changed: `@object-ui/i18n/locales` (the all-packs door) hands out each language complete.

**BREAKING** (`@object-ui/i18n`, TypeScript and the pack modules): the package entry's `en`, the exported `TranslationKeys` (`typeof en`) and the pack modules `@object-ui/i18n/locales/<code>` no longer hold the two groups. A `t()` call that names one still compiles, since its key is a `string`. A component that reads one of those keys calls `useGridImportNamespace()` (from `@object-ui/i18n/namespaces/grid-import`) or `useCapabilityWordsNamespace()` (from `@object-ui/i18n/namespaces/capability-words`) and renders it once the answer is `ready`; `useCapabilityDescription()` of `@object-ui/fields` already does the asking. Code that reads the catalogue objects directly imports the language from `@object-ui/i18n/locales` instead (`builtInLocales`, or one by name, such as `en`), where each is complete.
