---
"@object-ui/fields": patch
"@object-ui/i18n": patch
---

fix(fields): a click on a formula heading in the record picker no longer replaces the table by an error

Clause-②: no
Metadata-protocol: none

- In the table under *Browse all records* of a lookup, every heading offered a sort. The server refuses a sort by a formula, by a field its author marked `sortable: false` and by a field of a related record, and the whole table gave way to its answer. Such a heading offers no sort now. The other headings do, as before.
- Should the server refuse a sort all the same, the records stay in the order they had and one sentence says so. A search in the same window works.
- A grid passed through `renderGrid` gets an `onSort` that does nothing for a field the server does not sort by.
