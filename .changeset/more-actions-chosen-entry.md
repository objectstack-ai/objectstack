---
'@object-ui/components': patch
---

fix(components): a page opened from a record's "More actions" menu no longer starts with that menu open over it (#45785)

Clause-②: no
Metadata-protocol: none

- An action chosen in the menu that opens another page of the record, such as a print page, left the menu open on top of the page it opened. The header drawn after a chosen action now starts with its menu closed: on the page the action opens, on the way back to the record, and when the record comes back with an approval that changes its buttons.
- A menu opened while the record is still loading stays open and gains the record's actions, as before.
