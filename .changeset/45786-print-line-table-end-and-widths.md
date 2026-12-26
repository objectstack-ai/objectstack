---
'@object-ui/fields': patch
'@object-ui/components': patch
---

fix(ui): a printed document no longer ends with an empty sheet, and the column with the longest text gets the room the others leave

Clause-②: no
Metadata-protocol: none

- **A document ends on the sheet that holds its last content.** When the last line of a line table fitted at the foot of a sheet and the end of its card did not, the end went over alone: one more sheet with nothing but its page number. The last line now stays on one sheet with the end of its card. The console's own space around a print page, and the distance the last region of a page with `repeatHeader` kept to a next one, no longer make a sheet either.
- **The widths of a printed line table are counted from the names a lookup or a unit shows**, not from a fixed width for each of them, and in the type the table is set in, also when a page sets smaller type with `responsiveStyles`. On a Letter order in the type HotERP uses, the description goes from 102 px to 230 px.
- The help button in a column's heading is not printed: nothing on paper can open it, and it broke short headings in two.
