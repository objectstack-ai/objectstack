---
'@objectstack/objectql': patch
---

fix(objectql): a create that leaves out a field its stored expression reads stores the computed value

Clause-②: no
Metadata-protocol: none

A field with a column and an `expression` was computed on a create from the fields the caller sent. A field the caller left out was not there at all, so `coalesce(record.discount, 0)` failed, and the record was stored with no value until somebody edited it. Every total over it was short.

- **A declared field that a create leaves out now reads `null` in the expression**, as it does on an update and on a create that sends `null`. One record, a batch, and a batch that stores the rows it can.
- **A `required` stored field follows its value.** A create refused as `required` only because the expression failed on a field left out is now stored.
- **`has(record.x)` is `true` for a declared field on a create too**, as it is on an update. `has(record.x) ? record.x : 0` alone does not guard an empty field: write `coalesce(record.x, 0)`. An expression that does arithmetic after such a guard had a value from the create and lost it at the next edit. Now it has none from the start, and a create is refused where that field is `required`.
- **What the database, a hook and the caller are handed is unchanged.** The `null` is for the expression only, so a default of the column still applies.
- **An expression that names a field the object does not have** still stores no value and is reported once. So does one that reads a value written later in the create: `id`, `created_at`, `updated_at`, the organization, a home-currency amount or a base quantity. A record number is still waited for. An external object is unchanged.

Records stored without a value until now stay so until they are edited. `os migrate stored-expressions` lists them and writes nothing; run it again with `--apply` to fill them (`--object` and `--field` narrow the run). Add `--changed` where an expression uses `has()`: that also rewrites values that differ from what the expression gives now.
