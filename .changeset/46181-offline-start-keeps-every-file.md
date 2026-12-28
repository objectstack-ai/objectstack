---
'@object-ui/console': patch
---

fix(console): an offline start has every file of the first visit

Clause-②: no
Metadata-protocol: none

After the first visit the Console can start without a network. It cached only the first 250 files of that visit, the length at which the browser stops its own list of them, so a start without a network could show "Something went wrong" instead of the sign-in page. The list now has room for all of them.
