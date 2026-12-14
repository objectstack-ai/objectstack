---
'@object-ui/app-shell': patch
---

fix(record-page): Configure tabs offers the Tasks and Notes tabs

Clause-②: no
Metadata-protocol: none

On a record page, 「…」 → Configure tabs now lists the Tasks and Notes tabs (a record pointer's list, such as `sys_task.record_id` and `sys_note.record_id`). One the page shows sits in the editor where the page draws it, and can be moved, renamed or hidden like any other tab; one the page does not show waits in the Hidden area, and restoring it adds the tab to the page.

Before, the editor never listed either tab, so an administrator could not arrange, rename or hide a Tasks tab the page drew, and could not add one. Saving kept a tab the editor did not list, but on an installed app the preview drew the page without it while the editor was open.

A Tasks or Notes tab nobody named is still no tab, and saving writes nothing for it: on an installed app it is not written hidden, so a later version of the app can still add it. Studio now spells a record pointer list beside a lookup of the same object `child.field`, as the derivation reads the bare name.
