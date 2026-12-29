---
'@object-ui/core': patch
'@object-ui/react': patch
'@object-ui/plugin-form': patch
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
'@objectstack/spec': minor
---

fix(ui): the lines of a document always come in an order

Clause-②: yes (widening)
Metadata-protocol: semantic

The lines of an invoice could show as 3, 1, 0, 2: the record page asked for them without a sort, so the database chose the order. The lines of a document (a `master_detail` child) now always ask for one, on the record page, in print and on the approval page:

1. The `sort` written on the page's `record:line_items` or `record:related_list`.
2. Else the sort of the child's default list view. The related lists a record page derives already went by it; the two blocks written on a page now do too.
3. Else the lines' position field, the one the line grid stamps (a `number` field named `position`, `sort_order`, `sequence`, `line_no`, `line_number` or `sort`).
4. Else the order they were created in.

A field the reader may not see, or one the server does not sort by (a formula, or `sortable: false`), is left out of steps 2 to 4. A `lookup` child keeps the order it had, and so do the short lists of a `record:reference_rail`, which ask for no order.

The two blocks read the default list view off the objects the page around them was handed (`HostObjectsContext`, read with `useListedObject`, which answers a `ListedObject`), so they ask in the right order from their first read on, and the lines do not move when something else on the page loads the object registry.

The grids people drag lines in, in the edit form and in a record page's edit state, go by the position field, else by the order of creation, and never by the list view's sort. Lines saved together carry the same time, so without a position field their order is fixed, but it is not the order they were typed in. Give the child a `position` number field to keep that.
