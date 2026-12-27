---
'@objectstack/spec': patch
'@objectstack/plugin-sharing': patch
---

feat(sharing): a sharing rule's grant to a business unit is honoured as one row for the unit, on every read, bulk update and edit check

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — the rows are written by the platform, and the words of a sharing rule do not change

Second step of storing a sharing rule's grant to a business unit as one row for the unit (ADR-0170). **No server writes such a row yet**, so what anyone can read or edit stays the same after this upgrade.

- A `sys_record_share` row a sharing rule wrote for a business unit admits the people the unit reaches: its own members for `business_unit`, and the members of every unit below for `unit_and_subordinates`. Lists, counts, aggregates, bulk updates and the edit check on one record all answer the same. An `edit` row gives edit; no row gives delete.
- A person's units are read at each operation and kept nowhere, so a person who leaves a unit has no access through it at the next request, with no grant rewritten. A person in no unit pays one read of their memberships.
- A row counts only under the organization it carries, and only when a rule wrote it. If the units cannot be read, unit rows admit nobody for that operation and the server logs one warning; what a person owns or was given themselves is unchanged.
- `listShares` gives one line for a unit and its width, and `RecordShare` gains the optional `rule_name`, the sharing rule behind the row.
- A declared rule that shares with a person holds no row for a business unit; the check at start removes one.
