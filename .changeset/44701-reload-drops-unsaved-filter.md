---
'@object-ui/app-shell': patch
---

fix(ui): reloading a list drops its unsaved filter every time

Clause-②: no
Metadata-protocol: none

A reload of a list is meant to open the view as it is declared, without the filter, search, sort, grouping and quick filters the reader had not saved. In many reloads they stayed: the page asked "was this a reload?" once, in a render React could throw away, and the next render took the address for an opened link. The answer now holds until the list is on screen under its cleaned address, so the toolbar and the address agree after every reload. A list that the page moves onto its canonical address first (an app's name alias, a short view name) counts as the reloaded one.

A link opened in-app still applies, also when it carries the state the reload just dropped: that link was ignored before while the list stayed open.
