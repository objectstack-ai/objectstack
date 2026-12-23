---
'@object-ui/app-shell': patch
---

fix(console): a menu entry that filters on a field that holds several values opens its records instead of an error

Clause-②: no
Metadata-protocol: none

An app menu entry can carry a URL filter, such as "Tags is Urgent". On a field that holds several values (a multi-select, checkboxes, tags, or a relation or people field that allows several), opening the entry said that the view's query was refused and listed nothing. The page now lists the records whose value includes the one in the filter, and App Studio's preview of the entry shows the same records.

Menu entries, bookmarks and links that already exist work as they are. On such a field the page's "Filtered by" tag reads "contains" and names the option or the record. "Save as view" on that page saves a condition that opens. An entry on a single-value field is unchanged. Nothing to migrate.
