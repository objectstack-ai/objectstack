---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a condition of a line grid column that the grid cannot evaluate is refused, in a page too

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #47873

<!-- adr-0087: registered grid-column-condition-root-refused -->

**BREAKING** `os validate`, `os build`, `os lint` and the save or publish of a page or an object refuse a condition of a line grid column that reads what the grid does not bind. Until now the grid fell back in silence when it could not evaluate one: the column showed, or the cell was not locked or marked as required.

- **In a page** (new rule `page-grid-column-condition-invalid`): `visibleWhen`, `readonlyWhen` and `requiredWhen` of a column in a `record:line_items` block or in a `details[]` entry of an `object-master-detail-form`. The sentences are those the same column gets on an object.
- **On an object** (`expression-invalid`): `readonlyWhen` and `requiredWhen` of a `fieldGroups[].formColumns[]` entry. `visibleWhen` was judged there already.

FROM `visibleWhen: "record.item != null"` TO `visibleWhen: "parent.has_items == true"`: the question is asked once for the whole grid and reads only the header, as `parent`. A rule about one line belongs in `readonlyWhen` or `requiredWhen`.

FROM `readonlyWhen: "data.status == 'paid'"` TO `readonlyWhen: "parent.status == 'paid'"` (a header field) or `"record.status == 'paid'"` (a field of the line). No other name is bound in a cell. A name the condition binds itself, such as the element of an `exists`, is fine; this also ends a wrong refusal of such a `visibleWhen` on an object.

A condition that joins such a read, by `||` or `&&`, to one the grid binds did answer wherever the bound part decided (`record.locked == true || current_user.id == 'u1'` locked the locked lines). Rewrite it, do not remove it.

Stored pages and objects keep loading and draw as before. Not judged: the columns of a `grid` field in an `object-form`, and those of an `<ObjectForm subforms>` entry in a page source.

New exports of `@objectstack/lint`: `validatePageGridColumnConditions`, `PAGE_GRID_COLUMN_CONDITION_INVALID` and the type `PageGridColumnConditionFinding`.
