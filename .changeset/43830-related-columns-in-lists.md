---
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/components': patch
'@object-ui/core': patch
'@object-ui/react': patch
'@object-ui/types': patch
'@object-ui/i18n': patch
---

feat(plugin-grid): a list column can show a field of the related record

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: follow-up owed — #44059

A list view that names a field of a related record as a column (`account.industry` on a deal list) now draws it. Before, the column was requested and its cells showed a dash.

- **Header**: both labels in the reader's language, 「Account › Industry」, unless the column carries its own label.
- **Cell**: drawn by the related field's own type: option colour and translation, date, percent, an amount in the related record's currency. It is read-only: no editor, no paste, no fill. The column menu shows both sort entries disabled, with the reason.
- **Blanks**: an empty field and a missing related record draw the usual empty cell. A related record the reader may not read says "No access". The server answers a deleted record's id the same way, so a lookup that still names a deleted record says "No access" too.
- **Permissions**: a reader who may not read the lookup, the related field or the related object gets no such column.
- **Phone cards, and the compact and short lists of a page block**, draw the column too. On a phone card a related number or amount stands under its label, and never in the card's amount slot, which stays the record's own.
- **Refresh**: saving the related record in the console reads the list again in place.

A column whose related field no longer exists draws empty cells. An export leaves such a column out and names it, as it does the columns the reader may not export; every other related column is in the file under its own header (#43831).

New for hosts: `TableColumn` takes `cellValue`, a reader for a value that does not stand on the row under `accessorKey`, and `sortDisabledReason`. `useDataInvalidation` takes a list of object names. `@object-ui/core` exports `readRelatedCell` and `relatedColumnTargets`, and `RelatedColumn` carries `target`. `@object-ui/plugin-grid` exports `useRelatedColumns`, `RelatedColumnCell`, `relatedCellValue` and `relatedRecordRefused`.
