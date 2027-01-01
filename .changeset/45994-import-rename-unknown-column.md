---
"@objectstack/service-datasource": patch
"@objectstack/mcp": patch
---

fix(datasource): an import `rename` of a column the table does not have is refused

Clause-②: yes (narrowing)
Metadata-protocol: none

**BREAKING** for an import call whose `rename` names a column the remote table does not have. FROM: the entry was ignored without a word, and the object was saved. TO: `400 column_not_found` with the names that are not there, as for an unknown `includeColumns`, and nothing is saved. Correct the name, or take the entry out.

The text of the MCP tool `import_object` says this, and says what happens to the first object when a table is imported again under a new name.

<!-- adr-0087: not-required (no-migration-prescription) `rename` is an argument of one import call and is stored in no metadata, so there is nothing to migrate -->
