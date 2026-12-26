---
'@object-ui/core': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-form': patch
'@object-ui/app-shell': patch
---

fix(ui): every entry that adds a line under a parent reads the child's `create.visibleWhen` against that parent

Clause-②: yes (widening)
Metadata-protocol: none

A child object's `userActions.create.visibleWhen` hid New on a related list under a parent it is false for, such as a closed order, while the other ways to add a line stayed. These now ask the same question of the same parent record:

- Add on a related list, when a pick creates a row of the list (`linkField`). An Add that moves an existing record under the parent is an edit and is unchanged.
- Add and Duplicate in a line table edited on the record page, in a `record:line_items` block, and in the Edit form of a parent with lines, which reads the parent as it stands in the form (a changed lookup or multi-value field once it is saved). Existing lines stay editable and removable. A create form has no saved parent and is unchanged.
- New on a related list's View All page, which also reads `create.disabledWhen` against the record the list was opened from. The record is read only when the child declares such a condition.

An object that declares no `create` condition behaves as before. The server's own rules are unchanged: this decides what is offered.

New on `@object-ui/core`: `relatedCreateVisible`, `evalCreatePredicate` and the type `CreatePredicateParent`, which New, Add and the line tables call. New on the View All page reads the same rule through its page's own hook.
