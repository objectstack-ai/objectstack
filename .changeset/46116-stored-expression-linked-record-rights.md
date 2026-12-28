---
'@objectstack/objectql': minor
'@objectstack/lint': minor
---

fix(objectql): a stored computed field that reads a linked record keeps its value when someone who may not read that record's field saves

Clause-②: yes
Metadata-protocol: semantic

What was wrong: `amount` on an order line is `record.quantity * record.product.cost`, a stored computed field. A clerk who may not read the product's cost renamed the line. The save computed `amount` with the clerk's rights, could not read the cost, and stored blank. The order's total dropped by that amount for everybody.

- **A stored computed field now reads the linked record with the platform's rights, whoever saves.** A create, an update by id, an update by a condition, an import, a flow and `os migrate stored-expressions` all store the same value. No stored value is replaced by blank because the person saving may not read a field.
- **A link the save itself sets counts only when the person saving may read the linked record.** A save that sets a reference to a record the person saving may not read is refused by the check on the reference, as before, and it answers as it does for a record that does not exist. A link that already stands is read as it stands.
- **One limit, for a `tree` parent.** A value read through a tree parent that is not shared with the person saving is stored blank, as before this release: a parent stored by an earlier release was not checked against what the person who set it may read. The next save by someone the parent is shared with computes the value.
- **What a reader is served is decided on read, as before.** A reader who may not read a field the expression reads, on the record or on the linked object, is not served the stored field: not in a record, the answer of a save, a filter, a sort, a group or an aggregate.
- **A linked record that is not shared with a reader does not hide the stored field from them.** The stored value is a copy the record holds. To keep it from a permission set, hide the stored field from that set.
- **A `formula` field is unchanged.** It is computed on each read, with the reader's own permissions.
- **`current_user`, `can()` and the clock in a stored expression** are still those of the save. A linked record that does not exist still computes blank.

The build says more:

- `stored-expression-cross-record-input` and `os explain` for it now say whose rights read the value and how to keep it from a reader.
- `security-rollup-source-unreadable` also reports a roll-up over a computed child field that a permission set is not served because of what the field is computed from: a field of its own record, or of a linked record. It names that field.
- `security-rollup-source-row-scoped` also reports a roll-up over a stored computed child field that copies a value from a linked object the set reads only some rows of.

A stack that was clean can get these two findings now. Both are advisory: a warning and a note, never an error. `--strict` fails on the warning, as it does on every warning. If the set is meant to read the total, say so with `rollupSourceUnreadableReason` on its entry for the summary field.

Rows that a save left blank before this release stay blank until they are computed again. Run `os migrate stored-expressions` once: it lists them and writes nothing. Run it again with `--apply` to fill them. Add `--changed` to correct a stored value that differs from the computed one. `--object` and `--field` narrow the run. Roll-ups over the field follow.

ADR-0079 has an addendum of 2026-12-27 that records this rule.
