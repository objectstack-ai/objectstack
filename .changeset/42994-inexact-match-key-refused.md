---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
---

fix(core,objectql)!: a number too long for a number field no longer matches, or creates, another record

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the import, batch upsert and create doors' answer to a number whose digits a number field cannot hold, so there is no rewritten form -->

**BREAKING** for an import or a batch upsert matched by a number field that holds numbers of 17 digits or more, or by any other field sent such a number as a JSON number, and for a create that sends such an `id` as a JSON number.

A JavaScript number holds an integer exactly only inside ±(2^53 − 1). A file whose match key was the number field `order_no` and held `9007199254740993` found the record `9007199254740992`, overwrote it and reported success. Measured on SQLite, PostgreSQL 16 and MySQL 8.0, in `upsert` and `update` mode, for a decimal with too many digits (`1234567890123456.79`), and for a batch upsert by `matchFields`.

- **Match key.** A row matched by a number field whose value the field cannot hold exactly now fails with the new row code `INEXACT_MATCH_KEY` (`400` on a batch row). It is never matched and never created, on a dry run too, and it is not reported as a duplicate key. This holds at the import door (`POST /data/:object/import`, the import job, a connector pull) and at the batch upsert (`POST /data/:object/batch` with `matchFields`). Only the key set the row is matched by is judged. FROM a number field as the key TO a text field: keep order, bank and transaction numbers of that length in a text field and match on it.
- **Match key sent as a JSON number.** A row matched by a field of any other type, such as a text field, fails with the same code when its value was sent as a JSON number past 2^53. FROM `"code": 9007199254740993` TO `"code": "9007199254740993"`. Two inputs lose their digits before they are read and are still matched as the number they read as: a decimal sent as a JSON number, and a number cell of an xlsx file matched by a text field. Send the first as a string, and format the column as text in the file for the second.
- **Create.** `POST /data/:object`, `createMany`, a batch create and `insertMany` answered success for an `id` sent as a JSON number past 2^53, and stored the row under the rounded key. They now refuse it with `VALIDATION_FAILED`, and refuse a fraction or an exponent no number holds where the object's key may be a number. FROM `"id": 9007199254740993` TO `"id": "9007199254740993"`.
- **Update.** `engine.update` with no `where` already refused a payload `id` that is a JavaScript number past 2^53. It now also refuses a string `id` with a fraction or an exponent no number holds, where the object's key may be a number. Of the REST routes this reaches the cross-object `POST /batch`, whose update names the row by an `id` in the body; it also reaches in-process callers. On SQLite such an update used to change a neighbouring row and answer success. The other routes name the row in the path.
- **Import of an external object keyed by a number.** An `id` cell past 2^53 keeps its digits, so the row is created under, or matched by, the key the file states. It used to be created under the rounded key.

A number column that is not the match key is unchanged: it stores the nearest number a double holds.

The sentences are the new `import_inexact_match_key` and `import_inexact_match_key_sent_as_number` entries of the validation message catalog, in all four platform locales. `ErrorCode` accepts one more value; `@objectstack/core`'s `MatchVerdict` and `MatchRowRefusalCode` each gain one member, and it exports `isInexactNumberCell`, `inexactKeyFields` and `inexactKeyRefusal`.
