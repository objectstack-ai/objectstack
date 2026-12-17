---
'@objectstack/lint': patch
'@objectstack/cli': patch
---

fix(lint): rules that ask whether a parent's field group places a child list read the groups the parent is served with

Clause-②: no
Metadata-protocol: none

Two follow-ups on the group placement of a child list (after the parent's field groups became the only thing that draws a child's table at a group):

- An unplaced `master_detail` child no longer counts as drawing a line grid. The option-label check (`display-rule-option-label`) used to judge such a field's `inlineColumns` predicates, and a field `uiReadonlyWhen` reading `parent.F`, as if the record page drew the grid. It now judges them only where a field group of the parent places the child, as it already did for a lookup.
- The rules that ask "does a group of the parent place this child" now read the groups the registry serves the parent with: its own `fieldGroups`, a group an extension adds with `place` (where the parent declares `fieldGroups`), or the whole arrangement its `.custom` package writes. Before, they read only the parent's own `fieldGroups`. This covers the line-items and association inline-edit advice and `inline-edit-needs-bulk`, `field-no-consumers` (inline grid columns), `approval-detail-editable-while-pending` and the option-label check above. `os lint` hands the data-model sweep the whole stack for the same reason. `lintDataModel` and `lintInlineEditBulk` take an optional `{ stack }` second argument; without it, the objects are read as a stack of their own, as before.

Nothing an author writes changes meaning. Nothing to migrate.
