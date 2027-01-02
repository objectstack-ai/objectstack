---
"@object-ui/app-shell": patch
"@object-ui/components": patch
"@object-ui/plugin-form": patch
---

A child table that a field group places now follows the group's `visibleWhen` in the create and edit form, as the group's own fields do. Lines already typed are still saved when the table is hidden. The record page no longer shows a developer note about bulk writes above the save bar while you edit.
