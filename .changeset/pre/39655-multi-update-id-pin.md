---
'@objectstack/lint': patch
---

fix(lint): `flow-multi-update-moves-stored-input` no longer warns on a `multi: true` update whose filter pins `id` by equality

Clause-②: no
Metadata-protocol: none

Who sees it: an app whose flow writes one row as a compare-and-set, an `update_record` with `multi: true` and a filter such as `{ id: cel\`vars.step.id\`, planned_amount: cel\`vars.step.planned_amount\` }`, where the patch sets an input of a stored computed field.

- **Before:** `os lint` warned that the stored computed value might differ between matched rows, and `os lint --strict` failed the build, although an equality on `id` matches at most one row.
- **Now:** a filter that pins `id` to one value (`id: V` or `id: { $eq: V }`, at the top level or in an `$and` member; `V` a literal or a CEL value) is not reported. An `id` under `$or` or `$not`, an `$in`, an `$ne`, or a `{ $field }` comparand is still reported. `os explain flow-multi-update-moves-stored-input` says so.
