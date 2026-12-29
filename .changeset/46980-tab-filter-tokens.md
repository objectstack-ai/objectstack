---
"@object-ui/plugin-list": patch
---

A list's preset tabs and quick filters resolve the same placeholders as the list's own filter

Clause-②: no
Metadata-protocol: none

The condition of a preset tab (`userFilters.tabs[].filter`) or of a quick filter was sent with its placeholder as written, while the list's own `filter` was resolved first. A tab that names `{record_id}`, on a list placed on a record page, was therefore refused by the server and showed an error instead of the records. Such a tab now goes through the same resolution as the list's own filter, for every placeholder that one knows (`{record_id}`, `{current_user_id}`, `{current_org_id}`, the relative dates, `{current_iso_week}`): in the rows, the counts, the grouping, the export, the filter handed to a board, gantt or tree, and the filter told to the host. A saved view keeps the placeholder as it was written.
