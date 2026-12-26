---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the sync wizard lets a person choose the column that says a record was deleted

Clause-②: yes (widening) — widened face: seven new `engine.studio.sync` keys in `@object-ui/i18n` (`flag`, `flagHint`, `flagEmptyHint`, `flagBitHint`, `flagNeededHint`, `flagNone`, `whichChangedFlag`; studio namespace, en and zh)
Metadata-protocol: none
Skills-docs: none — a choice in a screen, over a mapping key the skills already teach

**New object → Sync external data** recognised the source's "deleted" column by its usual names only, and offered no way to choose it. A source that keeps its deleted records and flags them in a column of another name, such as `removed_flag` or `作废`, had them copied as live records.

- With **Mark it as deleted here** chosen, the last step now asks which column shows that a record was deleted. A recognised column is already chosen. The list holds each yes/no, number and date column, less the one that identifies a record and the one the reads go by, because every record fills those. For a web service it also holds each field that was empty in every record tested, and says there that any later value marks the record, even a 0 written as text.
- With a yes/no column of a MySQL or PostgreSQL table, the wizard warns against a column of type `bit`: its 0 is read as a value today, so every record would be marked.
- "No such column" reads all records each time and marks the ones that are gone from the source, as before.
- A connected web service gets the same choice. Where only its changed records are read, marking deleted ones needs such a column, so the wizard asks for one before it creates the sync, and says what to do if there is none. Before, it offered no marking there unless it recognised a column.

Syncs that exist already are not changed. To give one a deletion column, name it as `deletedField` in the sync's mapping.
