---
'@object-ui/i18n': patch
'@object-ui/plugin-grid': patch
'@object-ui/console': patch
---

perf(i18n, plugin-grid, console)!: the import wizard's strings load when it opens, off the English pack every page load pays for

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-interface-only ui/packages/i18n/src/locales/en.ts#TranslationKeys) the key type of the console's own translation catalogue: no Zod schema, no spec declaration and no stored metadata reads it, so the compiler is the channel that reaches every caller -->

`grid.import.*` left the language packs (all eleven) for a new lazy namespace, `@object-ui/i18n/namespaces/grid-import`: one partial pack per platform locale table tag, fetched when the import wizard opens and merged into the page's i18next instance. `ImportWizard` (`@object-ui/plugin-grid`) waits for it itself, so a host opens it as before. Until the strings are in, the dialog shows the object's label over a skeleton, never English in a translated console nor a raw key; strings that cannot be fetched are said once, with a Retry. Once drawn, the wizard keeps the person's file and mapping through a language switch.

Every string is still in every language and no text changed: `@object-ui/i18n/locales` (the all-packs door) hands out each language complete, its pack merged with every namespace catalogue.

**BREAKING** (`@object-ui/i18n`, TypeScript and the pack modules): the package entry's `en`, the exported `TranslationKeys` (`typeof en`) and the pack modules `@object-ui/i18n/locales/<code>` no longer hold `grid.import`. A `t()` call that names one of its keys still compiles, since its key is a `string`. A component of your own that reads one calls `useGridImportNamespace()` (from `@object-ui/i18n/namespaces/grid-import`) and renders it once the answer is `ready`; code that reads the catalogue objects directly reads them from `@object-ui/i18n/locales`, whose languages are complete.
