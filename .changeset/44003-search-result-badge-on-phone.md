---
'@object-ui/app-shell': patch
---

fix(app-shell): on a phone, a search result with a long name stays inside the screen, with its type badge

Clause-②: no
Metadata-protocol: none

On the search page of an app, one long name or description made every card of its group as wide as that text, so on a phone the type badge at the end of each card was off the screen. The cards now keep the width of the page and shorten the text. Records found by the search do the same. On the desktop nothing changes.
