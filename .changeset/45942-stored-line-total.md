---
'@object-ui/plugin-form': patch
'@object-ui/i18n': patch
---

The total a line table saves on its parent (`totalField`) is the sum of the amounts the server stored. The browser sums it before the save, and it left out a new or changed line whose amount it could not work out itself: the `amount` expression calls a function (`round(...)`), or the page's `amount` column names a `type` and is not worked out in the grid. An order of 225 was stored as 125 until somebody saved its lines again. The form and the `record:line_items` table now check the total against the amounts the save returned, and write it again when it differs. If that second write is refused, the lines stay saved and a notice says the total could not be updated.

A person who may not see the amounts still leaves the total as it was: a roll-up (`summary`) field on the parent is right for everyone.

Clause-②: no
Metadata-protocol: none
