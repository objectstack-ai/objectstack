---
'@object-ui/fields': patch
'@object-ui/types': patch
'@objectstack/spec': patch
---

fix(fields): removing, adding or moving a line no longer overwrites the line numbers people typed

Clause-②: no
Metadata-protocol: none

A line grid can show the child's position field (a `number` field named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`) as a column, and people number their lines in it: steps 10, 20, 30. The next line removed, added or moved replaced the numbers of all lines with 0, 1, 2.

Such a grid now writes a number only where the order needs one:

- **Remove** changes no other line. The save sends the removal alone.
- **Move** gives the same numbers to the lines in their new order: 10, 20, 30 stay 10, 20, 30. A line without a number gets one, and of two equal numbers the lower line takes the next whole number, so the order still comes back after a reload.
- **Add** gives the new line the highest number plus the usual step (40 after 10, 20, 30) and writes no other line.
- **Duplicate** gives the copy a whole number between its line and the next one (15 between 10 and 20). Where there is no room, it keeps the number it was copied with.

A grid without that column, or with a column nobody can type in, numbers its lines 0, 1, 2 as before.

The descriptions of the grid's `sortField` and the upgrade note `line-position-field-is-a-number` now say this. No key, type or accepted value changes.
