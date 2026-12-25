---
"@objectstack/spec": minor
"@objectstack/core": minor
"@objectstack/rest": minor
---

feat(import): a saved mapping can name the key fields a row may leave blank

Clause-②: yes (widening)
Metadata-protocol: added

`mapping.blankKeyFields` lists fields of `upsertKey` that a row may leave blank. Such a row matches only a record where the field is empty too, so a price list with one price for everybody beside the prices of single customers can be imported again: `upsertKey: ['item', 'customer', 'valid_from'], blankKeyFields: ['customer']`. Until now a row blank in one key field had no key, and every import created it again.

Without the key nothing changes. The import refuses it, before any row, for a file that does not have the column, and on an upsert for a field the object fills itself when a record is created without it (a `defaultValue`, an option marked `default: true`, an `autonumber`, a `count` or `sum` roll-up, or a column the platform sets, such as `owner_id` or `created_by`), because a record the import creates is never blank there. The parse refuses a name outside `upsertKey`, and the key on a mapping with a `connectorSource` or a `datasourceSource`.

The name follows words the import already has: "blank" as in `skipBlankMatchKey` and `BLANK_MATCH_KEY`, and `…Fields` for a list of field names, as in `matchFields`.

The published description of `matchFields` now also says that a part of an address field is refused as a match key, as the import does, and the descriptions of `matchFields` and `skipBlankMatchKey` name `blankKeyFields`. Text only.
