---
'@object-ui/app-shell': patch
---

fix(console): a list page that names no source view no longer takes a filter from one of the object's views

Clause-②: no
Metadata-protocol: none

A `list` page whose `interfaceConfig` has no `sourceView` picks one of the object's views for its default columns and sort. It also took that view's filter, so the page showed part of the records and said nothing. It now shows every record its own `filterBy` and the reader's permissions admit. The view's quick filters (`userFilters`), which can narrow a list as it opens, are no longer taken either.

**Some pages will show more records.** This reaches a page with no `sourceView` on an object whose default view (or, without one, first list view) has a filter or quick filters. If the page should keep the narrower list, write that filter in the page's own `interfaceConfig.filterBy`, and quick filters in `interfaceConfig.userFilters`.

Unchanged: columns, sort and the other display settings are still borrowed, and a page that names a `sourceView` still gets that view's filter and quick filters.
