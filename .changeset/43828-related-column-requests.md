---
'@object-ui/core': patch
'@object-ui/plugin-grid': patch
'@object-ui/plugin-list': patch
'@object-ui/plugin-detail': patch
'@object-ui/plugin-dashboard': patch
---

feat(ui): a list column that names a field of the related record is requested through its lookup, so it no longer fails the list

Clause-②: yes (widening)
Metadata-protocol: none

`<lookup>.<field>` (`customer.industry`) names one field of the record a lookup points at. `os validate` refuses it on a list column, and this change leaves that verdict alone. What changes is what the console asks the server for when a column has the form.

Before, the dotted name went into the request as written, the data API refused it, and the whole list showed an error. Now every surface that builds a request from a column list (list view, grid and its groups, kanban and gallery cards, related lists, dashboard tables, both exports) asks for the lookup, selected and expanded, and never sends the dotted name. Such a column is not offered as a sort, asks the server for no footer calculation, and is dropped with its lookup when the reader may not read the lookup. An export carries the lookup in its place.

A dotted column that starts at a field which cannot be followed (a list of records, a person, a structured value) or that crosses two relationships is left out of the request instead of failing it. A list without a dotted column sends the same request as before.

`@object-ui/core` exports the reader the surfaces share: `parseRelatedColumn`, `columnRequestField`, `columnRequestFields` and the type `RelatedColumn`. `buildExpandFields` reads through it too. Nothing to migrate.
