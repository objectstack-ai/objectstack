---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(studio): the sync wizard lists datasources served by a plugin driver, such as an SAP OData service

Clause-②: no
Metadata-protocol: none

- **Sync external data** in Studio offered databases and web services only. It now also lists, under **Other systems**, each external datasource whose driver comes from a plugin, `@objectstack/driver-odata` today. Once a developer has declared the datasource, the sync is created without code: table, fields, schedule and deleted records, as for a database.
- A table of such a source whose key is several columns is refused in the first step, in plain words, before anything is written. A table of a database is treated as before.
- A source whose tables cannot be read now says that nothing can be synced from it, with the server's reason, for a database too.
