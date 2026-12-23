---
'@object-ui/app-shell': patch
'@object-ui/react': patch
'@object-ui/components': patch
'@object-ui/plugin-detail': patch
---

feat(console): a record opened from a list shows its name and the list's fields at once, before its page has loaded

Clause-②: yes (widening)
Metadata-protocol: none

Opening a record from a list used to show an empty page until the record's own read answered, one full round trip on a slow link. The list already held the record's name and the columns it showed, so the page now draws them at once:

- **The title and the row's fields draw immediately.** The page header names the record, and the details body shows the values of every field the list showed, from the row the list had.
- **Everything else shows as loading.** A field the list did not show draws a loading placeholder, never the empty dash, and no section folds away as empty while the record loads.
- **It is provisional.** The header and the body are marked busy (`aria-busy`) while they show the list's row, in-place editing is off, and the header's actions keep their loading state. When the record's read answers, its values replace the row's.

A record opened any other way (a link, a refresh, a new tab, a list that showed only the id) loads as before.

For renderer hosts: `RecordContextValue` gains an optional, display-only `provisionalData` member: values a host hands over while `data` loads. `page:header` draws the record's name from it and `record:details` draws the fields it carries, both marked provisional; nothing that acts on the record reads it. Hosts that leave it out behave as before.
