---
"@object-ui/plugin-kanban": patch
"@object-ui/fields": patch
---

Clause-②: no
Metadata-protocol: none

- **Kanban swimlanes (`@object-ui/plugin-kanban`).** A swimlane field value stored as an empty text now sits in the `Uncategorized` row with the records that have no value, as the column lanes already put them in one lane. Before, those records got a row of their own and were also counted, unmarked, in `Uncategorized`'s whole count, so on a board holding a window of its query that count read too high (objectstack#38261).
- **Unit catalog read (`@object-ui/fields`).** The quantity display's read of the organization's units and decimal places keeps a refusal (`401` / `403`) for the session, but reads again after any other failure, which used to leave every code without its label or decimal places until a reload. A table past one page (2000 rows) is read page after page, where it used to stop at the first page in silence (objectstack#37472).
