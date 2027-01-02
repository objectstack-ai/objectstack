---
'@object-ui/core': patch
'@object-ui/plugin-kanban': patch
'@object-ui/plugin-gantt': patch
'@object-ui/plugin-timeline': patch
'@object-ui/plugin-map': patch
'@object-ui/plugin-calendar': patch
---

fix(ui): kanban, gantt, timeline, map and calendar views titled by a select show the option's label

Clause-②: yes (widening)
Metadata-protocol: none

- A card, bar, entry, marker or event whose title field is a select or a radio field shows the option's label, in the reader's language. Before, it showed the stored value, such as `in_progress`. The heading of a record opened from one in a side panel follows the same rule, and so does an object whose name field is a select.
- A stored value that is none of the field's options is shown as it is stored.
- A timeline entry whose select is empty has its own record's name, as in the other views. Before, it had no title.
- A text typed over such a title in the gantt's row editor is refused with the read-only message: it is no value for the field.
- `recordTitleResolver` in `@object-ui/core` takes an optional `fieldOptionLabel`, which translates an option's label. Without it the declared label is used.
