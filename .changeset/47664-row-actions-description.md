---
'@objectstack/spec': patch
---

Clause-②: no
Metadata-protocol: none

The description of a list view's `rowActions` now says where the console draws them. On an object's list page they show once a row is ticked or right-clicked. With `selection: { type: 'none' }` in the view the row draws them itself: a button for its first `variant: 'primary'` action, the rest in the row menu. The text read as if every list row had the buttons. Nothing a view may write changes, and no behaviour changes.
