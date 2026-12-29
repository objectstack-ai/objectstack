---
'@object-ui/fields': minor
'@object-ui/types': patch
---

fix(fields): removing, adding or moving a line no longer overwrites the line numbers people typed

Clause-②: no
Metadata-protocol: semantic

A line grid can show the child's position field (a `number` field named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`, listed in `formColumns`) as a column, and people number their lines in it: steps 10, 20, 30. The next line removed, added, duplicated or moved replaced the numbers of all lines with 0, 1, 2.

Where people can type in that column, the grid now writes a number only where the order needs one:

- **Remove** changes no other line. The save sends the removal alone.
- **Move** gives the same numbers to the lines in their new order: 10, 20, 30 stay 10, 20, 30. A line without a number gets one, and where the move leaves two lines with an equal number, the lower one takes the next whole number, so the order still comes back after a reload.
- **Add** gives the new line the highest number plus the usual step (40 after 10, 20, 30) and writes no other line.
- **Duplicate** gives the copy a whole number between its line's and the next higher one (15 between 10 and 20). Where there is no room, it keeps the number it was copied with. A copy of the line with the highest number is numbered like an added line. No other line is written.

A grid without that column, or with a column nobody can type in, numbers its lines 0, 1, 2 as before.

What to check when you upgrade: no metadata has to change.

- Do not count on 0, 1, 2 in such a column any more: a hook, a report or an integration that reads the field as the line's index now finds the numbers people typed, with gaps. Sort by the field instead.
- A number that must stay with its line through a move needs a field with another name, because a move hands the numbers out again in the new order.
- Numbers that an earlier version replaced with 0, 1, 2 are not brought back.

The descriptions of the grid's `sortField` in `@object-ui/types` now say that typed numbers stay. No key, type or accepted value changes.
