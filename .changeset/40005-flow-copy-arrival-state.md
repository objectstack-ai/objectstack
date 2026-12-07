---
'@object-ui/app-shell': patch
---

fix(app-shell): a flow's "New similar" copy opens in Studio with its landing strip

Clause-②: no
Metadata-protocol: none

Who sees it: a Studio author who runs New similar on a flow.

- After New similar → Create, the copy opens in its package as before, and now with the strip that says it is a copy, which package it was saved in, and the server's sentence that the copy is switched off. Before, Studio's All metadata area settled the copy's address (it adds the `?package=` query the item page binds its saves to) and lost the strip on the way, so the copy opened with no word that it was a copy.
