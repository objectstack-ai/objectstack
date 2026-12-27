---
'@object-ui/components': patch
---

fix(ui): both ends of a date or time range can be read in the advanced filter

Clause-②: no
Metadata-protocol: none

In the advanced filter, a custom range on a date or date-time field showed two boxes with icons and no dates, because both shared one narrow cell. On a time field the second box ran over the button that removes the row. A range of dates or times now takes a line of its own under the field and operator: the two boxes stand side by side where both fit, else one under the other. A single date, a relative window such as This week, and a number range look as before.
