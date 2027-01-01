---
"@objectstack/spec": patch
---

fix(spec): a refused delete, save or print is explained in all eleven platform languages

Clause-②: yes
Metadata-protocol: none

The platform's own sentences for a refused operation (no permission, a record other records still use, a locked or closed record, a record that no longer exists, a print that failed) existed in English, Simplified Chinese, Japanese and Spanish. A reader in Arabic, French, Brazilian Portuguese, Russian, German or Korean got the English sentence, and a Traditional Chinese reader got the Simplified one. `BUILTIN_OPERATION_MESSAGES` now holds all 148 entries in every language of `PLATFORM_LOCALES`, under the new keys `zh-Hant`, `ar`, `fr`, `pt-BR`, `ru`, `de` and `ko`. The four existing languages read as before, and where the platform reads a deployment's own `errors.*` translation, it still wins over the built-in sentence.

A client that compares `message` with the English text for one of these languages now reads the translated sentence. Branch on `code`, which is unchanged.

The Arabic sentences for a refused field value now put every field name in «quotation marks»; some did and some did not.
