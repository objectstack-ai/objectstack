---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): a condition on a choice field picks its value from the field's options

Clause-②: no
Metadata-protocol: none

In the Studio condition builder (validation rule conditions, page block and hook conditions, and every form that mounts it), a row whose field is a `select`, `radio`, `multiselect` or `checkboxes` field with options now picks its value from those options. The picker shows each option's label with its stored value beside it, and writes the value. Before, the value cell was a free text box for every field, so typing the label an admin sees everywhere (`紧急`) produced `record.jinji_chengdu == '紧急'`, which no record matches because records store the option value (`jinji`).

A row whose literal is not one of the field's option values is warned under the row: an option label names the value it stands for, with a button that swaps the label for that value; any other literal is named as not an option value. A stored condition written with a label still opens as a row, shows its literal in the picker, and carries the warning. The warning is advisory and never holds the save. `tags` fields, fields whose options come from a shared picklist the catalog does not expand, and every other field type keep the free text box.
