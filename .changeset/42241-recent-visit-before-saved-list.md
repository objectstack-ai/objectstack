---
'@object-ui/app-shell': patch
---

fix(console): a page you land on is listed in Recent even when your saved list arrives after it

Clause-②: no
Metadata-protocol: none

The console records the page you land on as a recent visit as soon as it draws, and reads your saved recent list from the server at about the same time. When the page drew first, the saved list replaced the list on screen and the visit disappeared from Recent until your next visit, although it had been saved. Whether this happened depended on how fast the landing page drew, so two people landing on the same Setup Users list could see different results.

The saved list is now the starting point and whatever you visited, removed or cleared in the meantime is applied on top of it. A visit that changes nothing is still not written back. No metadata changed. Nothing to migrate.
