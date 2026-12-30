---
"@object-ui/plugin-list": patch
"@object-ui/app-shell": patch
"@object-ui/plugin-grid": patch
---

Clause-②: no
Metadata-protocol: none

While a shared list view is changed in Design mode, its field lists now offer every field of the object, as Studio does: the shown columns, Add column, Filter, Group, Row color, and a board's card fields and column summary. So an administrator can place a field in a view for the people who use it, also when their own permissions close that field to them.

Everywhere else these lists offer only the fields you may read, and this includes your own views opened while Design mode is on. Saving a view keeps a field you may not read in its place in the view, with its settings: a board's card field, a grouping level and a column summary as well as a column. A sort level does too, also when you change another level.

A sort always follows your own permissions, in Design mode as well: the Sort list, a column's header and a board's lane field offer only fields you may read. A filter condition or a quick filter you pick in Design mode on a field you may not read ends when you leave the mode, so the list goes back to its records. A link whose quick filter names such a field opens the view without it and says so.
