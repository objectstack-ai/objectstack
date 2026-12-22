---
'@objectstack/core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/plugin-security': patch
---

fix(security): a permission set served closed keeps what it denies

Clause-②: yes (widening)
Metadata-protocol: none

When an organization's adjustment of an app's permission set cannot be read, the set grants nothing until the adjustment is repaired or deleted (ADR-0168 D4.7). The closed set keeps its denials: the fields and tabs below stay closed.

- The fields kept closed, for reading and for editing, are every field the app's set hides or locks and every field the adjustment names. The names count as read only when the adjustment's `fields` is present and is a record; otherwise every field the app's set names is kept closed.
- The tabs kept hidden are every tab the app's set hides and every tab the adjustment names. When the adjustment's `tabPermissions` is absent or is not a record, they are the app's hidden tabs alone.
- Another held set's own grant on such a field still counts. A holder whose `viewAllFields` bit reads every field keeps reading these and cannot edit them until the adjustment is repaired.
- The access explanation's field layer names the permission set and the adjustment that cannot be read as the cause.

To lift it, adjust the set again or restore the app's default in Setup → Permission sets.
