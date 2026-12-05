---
'@object-ui/plugin-view': patch
'@object-ui/app-shell': patch
'@object-ui/types': minor
---

feat(ui-types, plugin-view): a single-choice (radio) field can group a kanban, and a filter or sharing-rule condition on it picks its value from the options

Clause-②: yes (widening)
Metadata-protocol: added

Who sees it: a builder adding a kanban view in the console (Add view, then Kanban) on an object whose status-like field was made in Studio as a single-choice field.

- The view-config field normalizer now puts the spec choice types `radio`, `multiselect` and `checkboxes` in the select category; before, they fell to text.
- The kanban group-by pick offers a single-choice field, and still offers a single user or lookup field and a boolean. It no longer offers a multi-valued field (`multiselect`, `checkboxes`, `tags`, a `multiple` select or reference), which the board cannot draw one lane per value for.
- The default group-by field is the first field that declares its own options, ahead of a user or lookup field listed before it.
- A filter or condition row on a single-choice (`radio`) field now gets the select operators and an option picker, as a `select` field does: the labels are shown and the option value is stored. This is the condition builder in Setup, Sharing rules, which used to draw a free-text box, so an admin typed the label and the rule matched no record. `FILTER_SELECT_LIKE_TYPES` and `FILTER_FIELD_TYPES` in `@object-ui/types` now include `radio`, so `FilterFieldType` and `FilterFieldSchema.type` accept it. `multiselect` and `checkboxes` stay out of that bucket: the server refuses equality and list membership on their stored arrays, and they keep their `contains` operators over their options.
