---
'@object-ui/plugin-list': patch
---

fix(ui): a list that declares its own empty text says "no matching records" when the reader's search or filter finds nothing

Clause-②: no
Metadata-protocol: none

A list view can declare an `emptyState`. Its text was drawn over any empty list, also one the reader had just emptied with a search or a filter, so a reader who mistyped a word in a to-approve list read that nothing waits for them while something did.

While the reader's own search or filter is applied, the list now draws what a list without a declared `emptyState` draws: "No matching records", the line about the current filters or search, and the button that clears them. None of the declared title, message, icon and link is drawn then. With no search or filter of the reader's, the declared empty state is drawn as before, also when the view's own `filter` is what leaves the list empty. Nothing to migrate.
