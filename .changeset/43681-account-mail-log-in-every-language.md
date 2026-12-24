---
'@objectstack/platform-objects': patch
---

fix(platform-objects): the account mail log, the migration journal, the package switches and the trusted keys read in the reader's language

Clause-②: no
Metadata-protocol: none

Four system objects were in no translation bundle, so their names, columns, options and help texts were English in every language: `sys_identity_email` (sign-in, verification and password-reset mail), `sys_migration_journal`, `sys_metadata_activation` and `sys_trusted_key`. They now read in Arabic, German, Spanish, French, Japanese, Korean, Brazilian Portuguese, Russian, Simplified Chinese and Traditional Chinese. The account mail log uses the same words as the email log beside it.
