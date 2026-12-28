---
"@objectstack/rest": patch
---

The import template marks an address column whose default leaves out a part the address must carry (#45980).

Clause-②: no
Metadata-protocol: none

With `requiredParts: ['city']` and a default of `{ street: '1 Main Street' }`, an import refuses a row that leaves the address blank: the default is filled in, and it has no city. The template did not mark that column, and on a field that is not `required` its instructions asked for the city only on rows that fill part of the address. The column is now marked `*`, and the instructions ask for the parts on every row, whether or not the field is `required`. What an import accepts has not changed.
