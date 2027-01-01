---
"@objectstack/spec": patch
"@object-ui/plugin-grid": patch
---

fix(spec): a refused field value is explained in all eleven platform languages

Clause-②: yes
Metadata-protocol: none

The platform's own sentences for a refused field value or import row existed in English, Simplified Chinese, Japanese and Spanish. A reader in Arabic, French, Brazilian Portuguese, Russian, German or Korean got the English sentence, and a Traditional Chinese reader got the Simplified one. `BUILTIN_VALIDATION_MESSAGES` now holds all 80 entries in every language of `PLATFORM_LOCALES`, under the new keys `zh-Hant`, `ar`, `fr`, `pt-BR`, `ru`, `de` and `ko`. The four existing languages read as before, and a deployment's own `validation.field.*` translation still wins over the built-in sentence.

A client that compares `message` with the English text for one of these languages now reads the translated sentence. Branch on `code`, which is unchanged.

The import wizard puts the row numbers of these sentences on the rows of the person's own file in every one of the eleven languages.
