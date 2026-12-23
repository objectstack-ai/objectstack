---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

Clause-②: yes (widening)
Metadata-protocol: none

Changing the object of a table, board, related list, number or other data block in the page designer now removes the block's columns, fields, sort and filter rules that the new object does not have, and lists the removed fields under the Object picker. Before, they stayed in the block and the app showed an error in place of the table.
