---
"@object-ui/app-shell": patch
---

fix(studio): an open metadata list shows what was just published without a reload

Clause-②: no
Metadata-protocol: none

After "Publish all", a list left open under the review sheet, such as Studio's object list, kept its former answer: a first app's list still said that there were no objects until the page was reloaded. The list now reads again on every metadata refresh, not only after a read that failed. The rows on screen, the search and the filters stay until the new answer lands. A hidden tab waits and reads once when it is shown.
