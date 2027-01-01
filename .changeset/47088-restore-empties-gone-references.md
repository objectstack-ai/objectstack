---
"@objectstack/objectql": patch
"@objectstack/rest": patch
"@objectstack/client": patch
"@objectstack/spec": patch
"@object-ui/core": patch
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
"@object-ui/plugin-view": patch
---

fix(recycle-bin): an optional link of a restored record comes back empty when its record is gone

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-interface-only ui/packages/i18n/src/locales/en.ts#TranslationKeys) the key type of the console's own translation catalogue: no Zod schema, no spec declaration and no stored metadata reads it, so the compiler is the channel that reaches every caller -->

A record in the recycle bin kept its links while the records they point at were deleted. Restoring it brought back an optional link to a record that no longer exists, and nothing said so.

- An optional `lookup` or `tree` field whose record is gone now comes back empty. A `lookup` with `multiple: true` loses only the records that are gone. A required lookup refuses the restore when none of its records is left, and comes back as it was otherwise, as before.
- If the other record is in the recycle bin too, restoring it fills the link again, unless somebody changed the field since. The bin is searched up to 2,000 entries for a record that went as a line of another one.
- The answer of a restore has a new optional key, `emptied`: a list of `{ object, id, field }`, one for each field that lost a record, also a multi-valued one that still holds others. It is absent when there is none. A field the caller may not query is left out. `RecycleBinRestoreReport` in `@objectstack/client` declares it.
- In the Console, the message after a restore names the fields of that list.
- `beforeRestore` and `afterRestore` hooks, roll-ups and the `data.record.restored` event read the record with those fields empty.

Columns the platform fills in (who created a record, who owns it, its organization) and `user` fields come back as they were, and so do an optional link whose store cannot be read at that moment and the lookup of an amount's `homeAmount.rateFrom`, since emptying it would change the exchange rate of the amount. Records restored by an earlier version are not changed.

The strings of Setup's Cloud Connection panel (`cloudConnection.*`) left the language packs (all eleven) for the lazy namespace `@object-ui/i18n/namespaces/settings-pages`, to keep the Console's first load under its size limit: the English pack's chunk goes from 80,606 to 80,182 gzipped bytes. The panel shows a skeleton until its strings are in. Every string is still in every language and no text changed.

**BREAKING** (`@object-ui/i18n`, TypeScript and the pack modules): the package entry's `en`, the exported `TranslationKeys` (`typeof en`) and the pack modules `@object-ui/i18n/locales/<code>` no longer hold `cloudConnection`. A `t()` call that names one of its keys still compiles, since its key is a `string`. A component outside those pages that reads one calls `useSettingsPagesNamespace()` (from `@object-ui/i18n/namespaces/settings-pages`) and renders it once the answer is `ready`; code that reads the catalogue objects directly imports the language from `@object-ui/i18n/locales` instead (`builtInLocales`, or one by name, such as `en`), where each is complete.
