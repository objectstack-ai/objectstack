---
'@objectstack/skills': patch
---

fix(skills): objectstack-data's validation rules list a row formatting rule that compares an option label as refused

Clause-②: no
Metadata-protocol: none

`rules/validation.md` § Option Values of `objectstack-data` still listed a view's or page block's `conditionalFormatting` among the positions that accept an option label with no finding. `os validate` and publish refuse it since `conditional-formatting-option-label` landed, so the item moves to the refused list: a list view's `conditionalFormatting`, in a view or an `object-grid`, `object-kanban` or `list-view` page block, except over rows the view or block is handed itself (a `value` provider, `staticData`, a board's `data`).

The file is no longer than before: the new item is paid for by cutting comments and clauses that restated the line beside them (the "no other type" sentence under the complete type table, two comments of the format example, the two single-event comments and the first clause of the delete note under Events). No rule is removed. Nothing an author can write changes.
