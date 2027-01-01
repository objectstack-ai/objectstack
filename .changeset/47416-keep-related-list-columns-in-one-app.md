---
'@objectstack/spec': patch
'@objectstack/metadata-core': patch
'@objectstack/objectql': patch
---

fix(spec): after the upgrade from 19.0.0, an app of several packages keeps the related list columns it chose

Clause-②: no
Metadata-protocol: none

19.1 retired `relatedListColumns` on a relationship field, and the platform converts it when an installed app loads: the columns move to the parent object. Where another package of the same app defines the parent, the columns were deleted instead, so the list showed its default columns. In HotCRM 7.1.0 that was 19 related lists, among them Quotes, Payment Plans, Invoices and Payments on an account.

The conversion now sees the whole app and keeps the columns:

- They go on a list placement of the package that brings the child object, as `os migrate meta` writes them. What the parent's own package declares in `relatedLists` is not changed, and columns it states there win.
- If the parent declares no `relatedLists`, its package gets the names of the lists in the order the page draws them, so no tab moves.
- A table that a field group of the parent places, and that has no tab, takes the columns as the group's `tableColumns`.

Each package is still converted only inside the range it declares. A parent package built after the retirement is not rewritten. Its page then shows the default columns in two cases: it declares no `relatedLists`, or a field group places the list and it has no tab. The start log names the list and says what to write. If no package of the app defines the parent, the columns are deleted as before.

On a parent that declares its lists, a list it does not name now stands at the end of the named tabs, before the lists of other packages that it does not name either.

No action is needed. The stored copy of an app was never rewritten, so the columns come back at the next start, also when the app already ran on 19.1.0.
