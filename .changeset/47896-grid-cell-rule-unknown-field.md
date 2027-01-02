---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a misspelt field in the `readonlyWhen` or `requiredWhen` of a line grid column is refused

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #47873

<!-- adr-0087: registered grid-column-cell-rule-unknown-field-refused -->

**BREAKING** `os validate`, `os build`, `os lint` and the save or publish of a page or an object refuse a `readonlyWhen` or `requiredWhen` of a line grid column that reads a field its record does not have. Until now the grid could not evaluate such a rule and fell back in silence: the cell was not locked, or not marked as required. `visibleWhen` of the same column was judged for this already.

- **On an object** (`expression-invalid`): a `fieldGroups[].formColumns[]` entry. The line is the child object the group's `relatedList` names.
- **In a page** (`page-grid-column-condition-invalid`): a column of a `record:line_items` block or of a `details[]` entry of an `object-master-detail-form`. The line is the `childObject`.

FROM `readonlyWhen: "record.shelff == 'A'"` TO `readonlyWhen: "record.shelf == 'A'"`: the message names the nearest field. A field of the header is `parent.FIELD`, a field of the line `record.FIELD`.

Two names a line can hold without a field:

- A computed column of the grid that is no field of the line is refused in `readonlyWhen`. That rule is asked of saved lines, and a saved line holds the value only once someone edits it, so the cell was not locked until then. Read the fields its `expr` reads, or make it a field. `requiredWhen` may read such a column when it has an `expr`; on a saved line it answers from the first edit on.
- A block the server adds on read (`attachedOnRead`) is refused in both. A rule that read one worked on saved lines and now has to read a field.

A rule that joins such a read, by `||` or `&&`, to one the grid can evaluate did answer wherever that part decided. Rewrite it, do not remove it.

Stored pages and objects keep loading and draw as before. Not judged: a record whose object the checked stack does not declare.
