---
'@object-ui/plugin-view': patch
'@object-ui/app-shell': patch
---

fix(plugin-view): a single-choice (radio) field can group a kanban

Clause-②: no
Metadata-protocol: none

Who sees it: a builder adding a kanban view in the console (Add view, then Kanban) on an object whose status-like field was made in Studio as a single-choice field.

- The view-config field normalizer now puts the spec choice types `radio`, `multiselect` and `checkboxes` in the select category; before, they fell to text.
- The kanban group-by pick offers a single-choice field, and still offers a single user or lookup field and a boolean. It no longer offers a multi-valued field (`multiselect`, `checkboxes`, `tags`, a `multiple` select or reference), which the board cannot draw one lane per value for.
- The default group-by field is the first field that declares its own options, ahead of a user or lookup field listed before it.
