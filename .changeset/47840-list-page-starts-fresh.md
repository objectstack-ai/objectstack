---
'@object-ui/app-shell': patch
---

fix(console): a list page opened from another one starts with its own tab, search and sort

Clause-②: no
Metadata-protocol: none

- Going in the menu from one list page to another over the same object kept what the reader had set on the first: the tab and its filter, the search text, the sort, the grouping and the ticked rows. The second page could show too few records with no filter on screen, until a reload.
- Each list page now opens with its own settings. A tab or chip chosen on a page still stays in that page's address, so a reload or a shared link keeps it.
