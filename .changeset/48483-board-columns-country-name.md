---
'@object-ui/plugin-kanban': patch
---

fix(kanban): a board grouped by a country or currency code heads its columns with the name

Clause-②: no
Metadata-protocol: none

- A board whose columns come from a text field with `valueDomain: 'iso_3166_alpha2'` heads each column with the country's name in the reader's language, as its cards read. Before, the column read `FR`. Columns past the loaded page are named the same way.
- A field with `valueDomain: 'iso_4217_currency'` heads its columns and its swimlanes as the form names the currency: "EUR — Euro". Before, both read `EUR`.
- A value that is no such code is shown as stored, columns the view declares keep their own titles, and moving a card still writes the code.
