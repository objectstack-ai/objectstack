---
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
'@objectstack/mcp': patch
'@objectstack/service-analytics': patch
---

fix(metadata-protocol,runtime,service-automation,mcp,service-analytics)!: a stored metadata table's body and content-hash columns are not evaluated, from whichever object a query reaches the table

Clause-②: yes (narrowing)
Metadata-protocol: none — no metadata key, accepted value or served document changes; what narrows is which queries are answered.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed and no stored row is rewritten; what narrows is which queries are answered, and a query has no stored form to convert -->

**BREAKING** narrowing of queries: a query of any object that reaches `sys_metadata` or `sys_metadata_history` through a reference field, and names there the body column (`metadata`), a content-hash column (`checksum`, `previous_checksum`) or the history's `change_note`, is refused with `INVALID_FIELD` (400), as a query of the table itself by those columns is. No switch restores it. Name a scalar column of the stored table in the condition instead (`type`, `name`, `state`), or read the item with a query of its own.

**The stored metadata tables' body and content-hash columns are not evaluated**: one rule at every door, from whichever object the query starts.

- **Who this reaches.** No object that ships with the platform declares a reference field into either table, and `os validate`, `os build` and the object save door refuse one. It reaches an object that a plugin registers with the engine in code.
- **The answer.** The refusal names the stored table as its `object` and the column as its `field`, and its message names the place in the query. A column counts as named wherever the query reads it, at any depth. A query that reaches through more than 8 related objects is refused with `INVALID_QUERY` (400); the engine answers 3.
- **Every door.** The data API, a host handler's and a body's queries and the automation record nodes (each a read, and an update or a delete by condition), the MCP data tools and analytics queries give the same answer for the same query.
- **Unchanged.** A condition by a scalar column of a stored table, on the table or through a reference field, is answered as before. The stored rows are unchanged; this is a rule of the read.
