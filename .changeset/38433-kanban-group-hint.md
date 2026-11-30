---
'@objectstack/lint': patch
---

Clause-②: no
Metadata-protocol: none

`list-view-kanban-group-field-uncategorical`: the hint offers a grid grouping only for a stored, single-valued field. A board grouped by a multi-valued field, a JSON-stored field (`json`, `address`, `composite` and the like) or a `formula` field is now pointed at a grid column instead, because the engine refuses to group a list by one of those (`400 INVALID_FIELD`); following the old hint produced a grid that passed `os validate` and opened on that error. `os explain` for the rule says the same, branch by branch.
