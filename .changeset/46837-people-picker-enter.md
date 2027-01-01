---
'@object-ui/fields': patch
---

fix(fields): Enter in the people picker chooses the one person the typed text finds

Clause-②: no
Metadata-protocol: none

- In a user field, type or paste a name or an email address and press Enter: the only person found is chosen, or the one whose whole name or email is that text. No arrow key is needed first, and the Enter also counts when it comes before the search has answered. Before, Enter chose nobody until an arrow key had moved to a row.
- Nobody is chosen when two people share the name, or when several are found and none matches the whole text. The list stays open.
- In a list cell, Enter on a typed text no longer closes the cell with its old value.
- A lookup field follows the same rule as before, and now also recognizes a code that the target object declares with a unique index over that one field. An Enter pressed before the answer used to recognize only a field declared `unique` and an autonumber.
