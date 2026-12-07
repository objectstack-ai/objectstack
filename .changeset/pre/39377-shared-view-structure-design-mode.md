---
"@object-ui/app-shell": patch
"@object-ui/i18n": patch
---

A shared list view's structure is now changed through the design mode; outside it, a shared view offers only 「Reset」 and 「Save as my view」 (objectstack#39377).

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator on a list page whose open view is a shared (saved) view.

- **Before:** the list's 「Update view」 → 「Save to this view」 asked for confirmation and saved and published the shared view at once, and the view settings panel saved it with its own Save.
- **Now, outside the design mode:** the list's draft offers 「Reset」 and 「Save as my view」 only, and the view settings open read-only with a line saying the view is changed in the design mode. Nothing is written to the shared view.
- **Now, inside the design mode:** 「Update view」 → 「Apply to this view」 stages the list (columns, their order, grouping, the default filter and sort) for the bar's 「Save」, and each edit in the view settings is staged the same way. The bar's 「Save」 saves and publishes the view; 「Cancel」 drops it unwritten. A view whose package is read-only, or that has unpublished changes in App Studio, is refused when it is selected, and the view settings say why.
- An ad-hoc filter or sort, column widths and the row height stay the reader's own and never light the bar's 「Save」. The reader's own views save at once, as before. Creating, deleting, renaming, pinning and sharing a view are unchanged.
