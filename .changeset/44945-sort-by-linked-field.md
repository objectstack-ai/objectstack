---
'@objectstack/lint': patch
---

fix(lint): a sort by a linked field gets a warning, and a page block that shows inline rows may sort by their keys

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: follow-up owed — skills/objectstack-ui/rules/list-views.md

**A new warning, `sort-field-by-record-id`.** A `lookup`, `master_detail`, `user` or `tree` field stores the id of the record it points at, and a list sorted by it follows that id. The column shows a name, so the list looks unsorted. `os validate`, `os lint` and `os build` now say so for a list view and for every stored page sort, and saving the view, object or page returns it as advice in the reader's language. Group by the field, or sort by a value stored on the object itself. Nothing is refused, and a list that already groups by the field is not warned.

**A page block with inline rows is no longer refused for sorting by them.** An `object-grid`, `object-gantt`, `object-map`, `object-calendar` or `object-timeline` that carries its own rows and also names an `objectName` was refused (`page-field-unknown`, 422 at the page save) when it sorted by a key only the rows have. The same held for a grid, gantt or map that reads another object through `data.object`. Its sort is no longer judged against an object it does not read.
