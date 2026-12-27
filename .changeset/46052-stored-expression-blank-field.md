---
'@objectstack/objectql': patch
---

fix(objectql)!: a create that leaves out a field its stored expression reads stores the computed value

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no key, accepted value or stored row changes and every saved expression stays valid; what narrows is the answer of a create on an object whose required stored field guards an empty input with has() alone, which a create sending null and every later edit already refused; whether such a guard was meant is the author's to say, so an upgrade can derive no rewritten form -->

**BREAKING** for an object with a `required` stored field whose `expression` guards an empty field with `has()` alone, such as `has(record.discount) ? record.price - record.discount : record.price`.

- FROM: a create that left `discount` out was stored. The record could not be edited afterwards: every edit answered 400 `VALIDATION_FAILED`, `required`. So did a create that sent `discount: null`.
- TO: the create that leaves `discount` out answers 400 `VALIDATION_FAILED`, `required`, too.
- Fix: handle the empty value in the expression, with `coalesce(record.discount, 0)` or `record.discount != null`. `has(record.discount)` is true for every field the object declares, also where it is empty.

A stored field that is not `required` and guards like this was given a value by the create and lost it at the next edit. Now it has no value from the start, until the expression handles the empty field.

What was wrong: a field with a column and an `expression` was computed on a create from the fields the caller sent. A field the caller left out was not there at all, so `coalesce(record.discount, 0)` failed, and the record was stored with no value until somebody edited it. Every total over it was short.

- **A declared field that a create leaves out now reads `null` in the expression**, as it does on an update and on a create that sends `null`. One record, a batch, and a batch that stores the rows it can.
- **A `required` stored field whose expression handles the empty field** no longer refuses such a create.
- **What the database, a hook and the caller are handed is unchanged.** The `null` is for the expression only, so a default of the column still applies.
- **An expression that names a field the object does not have** still stores no value and is reported once. So does one that reads a value written later in the create: `id`, `created_at`, `updated_at`, the organization, a home-currency amount or a base quantity. A record number is still waited for. An external object is unchanged.

Records stored without a value until now stay so until they are edited. `os migrate stored-expressions` lists them and writes nothing; run it again with `--apply` to fill them. `--object` and `--field` narrow the run. Run it too after you correct an expression.
