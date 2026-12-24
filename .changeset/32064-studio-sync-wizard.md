---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@objectstack/spec': patch
'@objectstack/driver-sql': patch
'@objectstack/service-datasource': patch
---

feat(studio): create a sync of an external table in three steps, and run it from the object

Clause-②: yes (widening)
Metadata-protocol: none
Skills-docs: none — a screen over items the skills already teach

**New object → Sync external data** takes one table of a connected database to a read-only object that is copied on a schedule. The person picks the table, checks the key, the column that says when a record changed and the fields, and says how often and who may see the records. The wizard then publishes four items in the package: the external object, the synced object, the mapping and the job, and starts the first copy. First version: databases only.

- A table with no column that says when a record changed can still be synced where a column never changes (a number or a date): each run then reads the whole table, and the wizard says so.
- What cannot work is said before it is created: a table with nothing to go by, a name that is taken, a deployment that runs nothing on a schedule, a host that turned syncs off (its reason, and no start) and a person without `setup.write`. When anything is refused, the drafts the wizard wrote are taken back.
- **Not in this version:** a deployment with several organizations (`isolated`), where the first step says so; and a package that holds other unpublished changes, which the publish would take along: publish or discard them first.
- A synced object has a **Sync** tab: the last run, the ones before it, why one failed, how many records were skipped because their change time is empty, whether deleted records were looked for, and **Sync now**.
- A record of a synced object says in one line that it is copied from another system and read-only here. The badge on the object's pages has its own wording for `managedBy: 'synced'`.

The drafted object of a remote table (`POST /api/v1/datasources/:name/object-draft` and `…/external/tables/:remote/draft`) now answers its `primaryKey` as field names (optional in `ObjectDraft`), as `lowest` a number no value of a 16- or 32-bit integer column is below, and a drafted number field carries the digits its column declares: `NUMERIC(12,2)` becomes `precision: 12, scale: 2`, a whole number `scale: 0`. The import (`POST …/external/tables/:remote/import`) stores the same digits, and `os datasource introspect` writes them. On an external object that is written to, a number with more digits than its column is then refused (`max_precision`, `max_scale`) and never rounded. `IntrospectedColumn` gains the optional `numericPrecision` and `numericScale`, which the SQL drivers fill in.
