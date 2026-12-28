---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(ui): "Move to Another Company" names the records whose number the chosen company already has

Clause-②: no
Metadata-protocol: none

A number can be unique inside a company (`unique: 'company'`), so a record cannot move to a company that already has its number. The dialog said so only after the move. Now it asks as soon as a company is chosen, and lists those records by name. For the details that go along it says how many cannot, and how many were not checked beforehand.

The move stays possible: it moves the others and reports the ones that stay, as before. The other company's record is never named. If the numbers could not be compared, one sentence says so, and that the move is still possible.
