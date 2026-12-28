---
'@object-ui/app-shell': patch
---

fix(ui): following the same filtered list link again filters the open list again

Clause-②: no
Metadata-protocol: none

With a list open, a link to that list with a filter applied once. After the reader removed the filter or pressed Discard, the same link changed the address and left the list unfiltered, because the page still took the state the first visit brought for its own. A state the page has since replaced in the address is no longer its own, so the link applies each time. A link whose filter is refused is now refused again too, with its notice, instead of leaving the refused filter in the address.

Back and Forward open each entry's list as its address names it. This now also holds when the list was changed on a later entry of the same list, for example with a record open beside it: Back used to keep the changed list under the older address.
