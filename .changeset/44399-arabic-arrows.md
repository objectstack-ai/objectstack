---
'@object-ui/app-shell': patch
'@object-ui/components': patch
'@object-ui/fields': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-list': patch
---

fix(ui): in Arabic, an arrow points the way the person moves, and the left and right keys follow it

Clause-②: no
Metadata-protocol: none

In the Arabic console:

- The arrow icons for back, previous, next and "from, to", and the chevron of a closed group, point to the side the page reads to. They pointed the other way. An arrow written as a text character, such as "old → new" in a record's history, stays as it was. One rule in `@object-ui/app-shell/styles.css` and `@object-ui/components/style.css` turns them; a page that loads neither sheet keeps its arrows as they were.
- The left and right keys move to the cell, tab, record or file on that side: in a table, on the tab row of a record, between records and in the file preview.
- Dragging the edge of a record's details column outward makes it wider. It made it narrower.
- The heads of the compact list stand over their columns.

A left-to-right console looks and works as before.
