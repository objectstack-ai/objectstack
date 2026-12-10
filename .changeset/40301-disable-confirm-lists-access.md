---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the Disable package confirmation lists the positions and permission sets that go out of service and how many people lose the access they grant

Clause-②: no
Metadata-protocol: none

Setup › Installed apps › Disable said only that the package stops serving every user. A package that holds positions or permission sets (a self-built one that Setup made to hold a position, for example) took them out of service with it, and every holder silently lost that access. The confirmation now lists each position and permission set the package holds, read from `GET /packages/:id/export`, and how many people hold one of them: an active assignment of one of its positions, or an active direct grant of one of its permission sets bound to this package or to none, each person counted once. A count that cannot be read says so rather than showing `0`. A package that holds neither shows the dialog as before. No server route or answer changes.
