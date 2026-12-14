---
'@objectstack/plugin-auth': patch
'@object-ui/plugin-grid': patch
'@object-ui/i18n': patch
---

fix(import-users): a user that already exists is refused on the dry run too, and identity row errors read in the reader's language

Clause-②: yes (widening)
Metadata-protocol: none

- `POST /auth/admin/import-users`: a row whose user already exists now answers `code: USER_ALREADY_EXISTS` with `field: email` (or `phone_number` under `matchBy: phone`), on the import and on a dry `insert` alike. Before, the import answered the generic `IMPORT_ROW_FAILED` with better-auth's English sentence, and the dry run counted the row valid. `upsert` is unchanged.
- The import wizard reads the identity import's row codes (`INVALID_EMAIL`, `INVALID_PHONE`, `NO_IDENTITY`, `PHONE_NOT_ENABLED`, `INVITE_REQUIRES_EMAIL`, `EMAIL_SERVICE_REQUIRED`, `USER_ALREADY_EXISTS`) as its own localized sentences, labelled with the column they refuse, and no longer repeats a server refusal of an email cell its own check already flagged.
- An email cell the wizard refuses reads "Not a valid email address" (new `grid.import.invalidEmail`) instead of "Invalid email" built from the raw field type; `grid.import.invalidType` is kept, no longer read (it shipped in `@object-ui/i18n`; retiring it is a separate change). Seven new `grid.import.*` keys in every language pack.
