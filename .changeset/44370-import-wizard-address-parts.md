---
"@objectstack/core": patch
"@objectstack/rest": patch
"@object-ui/plugin-grid": patch
---

feat(import): the import wizard offers the parts of an address

Clause-②: yes
Metadata-protocol: none

A file holds an address in several columns, and only a saved mapping could send them to the parts of an address field. Now the wizard's column step lists the parts beside the field ("Mailing Address › City"), so a person can map each column by hand.

- **Matched by itself** when a column is headed by the part (`mailing_address.city`, "Mailing Address City"), or by the part's own label ("City") where the object offers one address and no field takes the column.
- A field is mapped whole or by its parts, not both. A required address is satisfied by any of its parts.
- **The import API** takes the same keys without a saved mapping: a renamed column, a column header or a JSON row key `mailing_address.city`. The parts become one value by the rule a saved mapping follows. Before, each such row failed as an unknown field. An import that fills the address both whole and by part is refused before any row, and both columns are named.
- The import template's instructions give those column headings for an address.
