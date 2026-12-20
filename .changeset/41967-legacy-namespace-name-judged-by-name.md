---
'@objectstack/plugin-security': patch
---

fix(security)!: a legacy `namespace__name` object is judged by its own name

Clause-②: no (narrowing)
Metadata-protocol: none

The authorization middleware judges an operation under the object's name, the identity a permission set grants, never under its storage name (ADR-0129 D1). The engine hands the middleware chain an object's table, and for an object in the legacy `namespace__name` form the table drops the namespace: `crm__account` arrives as `account`, which no permission set names. A member whose permission set grants such an object by name was refused `PERMISSION_DENIED` on every engine door (`find`, `findOne`, `count`, `aggregate`, `insert`, `update`, `delete`); those operations are now judged under the name, so the grant opens them. A member whose sets do not grant the object is refused as before. An object whose name is its table is judged as before, unless a legacy-named object resolves to the same storage name: the registry then answers the first object registered under that storage name (`resolveObjectKey`), and the operation is judged under that object's name.

**BREAKING**: a permission set must key a legacy-named object by its registered name; a set keyed by the object's storage name no longer applies to it, in either direction. Neither its granting entries nor its limiting entries are read for the object: an explicit entry that narrows a `'*'` entry, a field rule, a row-level policy and a field edit lock keyed by the storage name all stop applying. Fix: author those entries under the registered name (`crm__account`, not `account`).

<!-- adr-0087: not-required (no-migration-prescription) a runtime judgement of which name a permission set entry applies under; no authorable key, export or stored shape changes -->
