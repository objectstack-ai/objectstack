---
'@objectstack/spec': patch
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/metadata-protocol': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-auth': patch
'@objectstack/mcp': patch
'@objectstack/runtime': patch
---

fix(objectql)!: a query names only fields its object declares

A `where`, `orderBy`, `groupBy`, aggregation operand, aggregation `filter` or
aggregate `orderBy` name must be a field the object declares — its `fields` map,
plus `id`, `created_at`, `updated_at`. A name that is none is refused before the
driver runs: `INVALID_FIELD` / 400, and a sort position `INVALID_SORT` / 400 —
the code the engine's own sort door already answers. The engine read path and
the REST data door decide a name through one shared field-set resolver
(`@objectstack/spec/data`), so the two answer alike. The rule holds at every
`$and` / `$or` / `$not` level with no depth limit, and it covers a write by
condition (update / delete by filter) and each `expand` entry's own condition,
judged against that entry's target object.

Narrowing. The aggregate field-level-security gate judges each aggregation's own
`filter` and the aggregate's `orderBy` by the caller's field rights, as it
already judges the aggregate's members. An aggregate `orderBy` that names an
aggregation alias equal to a field the caller may not read stays refused.

BREAKING. FROM: a query, hook, flow or saved filter could name a field the
object does not declare in `where`, `orderBy`, `groupBy` or an aggregation, and
the answer depended on the door: `INVALID_FILTER` / 400, `INVALID_SORT` / 400 or
the analytics read path's own code. TO: one answer everywhere, before the
driver: `INVALID_FIELD` / 400, at a sort position `INVALID_SORT` / 400. A read
scope that names such a field is refused as `READ_SCOPE_COMPILE_FAILED` / 500,
the name in the operator's log only. The refusal binds every caller, a system
context included. An aggregation `filter` or an aggregate `orderBy` on a field
the caller may not read is refused by the aggregate field-rights gate. The MCP
data tools refuse an object held with no readable field schema. Fix: name a
declared field of the object (its `fields` map, or `id` / `created_at` /
`updated_at`) — correct a stale or mistyped name, or declare the field; for an
object with no readable field schema, declare its fields; for an aggregate,
order or filter it on a field the caller can read. A by-id read or write
(`where: { id }`) is unaffected, and `os validate` reports such a name in a
metadata-authored query (a saved filter, a view's filter) at authoring time so
it is caught before deploy.

- An object that declares a field schema is judged by it, external-datasource
  objects included. An object the registry holds with no readable field schema
  at all cannot have a name checked against its columns, so the MCP data tools
  (`query_records`, `get_record`, `aggregate_records`) refuse it for a
  non-system caller, after the disabled-package and exposure verdicts; a name
  the registry does not hold is left to the engine, which answers its existence
  (`OBJECT_NOT_FOUND` / 404). A route that names its object in its own
  declaration, such as a custom endpoint, is unaffected. The refusal is one
  shared check (`@objectstack/core`) both MCP transports raise.
- The sign-in adapter (`@objectstack/plugin-auth`) names the sort column as the
  object declares it: a read whose sort key comes from the auth library is
  ordered by the column the object's schema maps that key to, so it names a
  declared field like every other read.

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: updated here
Security-touching: yes

<!-- adr-0087: not-required (no-migration-prescription) this refuses a query that names a field its object does not declare, at the engine read path; it retires no authorable property, exported symbol or type, so there is nothing for an upgrade channel to transform and no migration prescription to register -->
