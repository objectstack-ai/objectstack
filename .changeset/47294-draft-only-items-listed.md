---
"@object-ui/app-shell": patch
---

fix(ui): a Studio list shows the items that were only saved as a draft, for every metadata type

Clause-②: no
Metadata-protocol: none

An item that was saved as a draft and never published was missing from its list in Studio, so the only way back to it was the review of all pending drafts. Every type that uses the shared list was affected: forms, pages, reports, dashboards, flows, permission sets and the rest. The list now has a row for such a draft, marked "Unpublished", which opens the item as usual. The row goes away when the draft is discarded, and becomes an ordinary one when it is published. Until then it has no Active switch, no clone and no selection box, because those act on published items.

While a list with no published item still waits for its drafts, it says that it is loading, not that it is empty.
