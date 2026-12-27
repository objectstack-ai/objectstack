---
'@objectstack/objectql': minor
'@objectstack/spec': minor
---

fix(objectql)!: a create that leaves out a field its stored expression reads stores the computed value

Clause-②: yes (narrowing)
Metadata-protocol: semantic — no key and no accepted value changes, but an unchanged stored `expression` now reads `null` where it met a missing field.

<!-- adr-0087: registered stored-expression-reads-a-left-out-field-as-null -->

What was wrong: a field with a column and an `expression` was computed on a create from the fields the caller sent. A field the caller left out was not there at all, so `coalesce(record.discount, 0)` failed, and the record was stored with no value until somebody edited it. Every total over it was short.

- **A declared field that a create leaves out now reads `null` in the expression**, as on a create that sends `null`. One record, a batch, and a batch that stores the rows it can.
- **A `required` stored field whose expression handles the empty field** no longer refuses such a create.
- **What the database, a hook and the caller are handed is unchanged.** The `null` is for the expression only, so a default of the column still applies.
- **An expression that names a field the object does not have** still stores no value and is reported once. So does one that reads a value written later in the create: `id`, `created_at`, `updated_at`, the organization, a home-currency amount or a base quantity. A record number is still waited for. A create in an external object is unchanged.

**BREAKING** for a stored field whose `expression` guards an empty field with `has()` alone, such as `has(record.discount) ? record.price - record.discount : record.price`. `has(record.discount)` is now true for every field the object declares, also where it is empty, on every create and every edit, except on a create in an external object.

- **The fix:** handle the empty value in the expression, with `coalesce(record.discount, 0)` or `record.discount != null`.
- **A create that leaves `discount` out:** it stored a value on every database. Now a `required` stored field refuses it with 400 `VALIDATION_FAILED`, `required`, and one that is not `required` is stored empty.
- **An edit of a record that holds no `discount`, on a SQL database:** unchanged. It already refused the record where the field is `required`, and emptied the field where it is not. So such a record could be created and then never edited.
- **The same edit on MongoDB and on the in-memory driver**, which keep only the fields that were written: it computed the value before. Now it answers as on SQL: refused where the field is `required`, emptied where it is not. An update of many records by a filter is not refused there; it leaves the old value in place, also when the price changes, as it already did on SQL.

An expression that handles the empty field gains on those two drivers as well. Such an edit was refused, or emptied the field, and `os migrate stored-expressions` could not fill it. Both now store the value.

Records stored without a value until now stay so until they are edited. `os migrate stored-expressions` lists them and writes nothing; run it again with `--apply` to fill them. `--object` and `--field` narrow the run. Run it too after you correct an expression.
