---
'@objectstack/formula': patch
---

fix(formula): a `timestamp()` call ordered against a number field is refused behind a text-field warning too, takes the record-root outcome, and the reverse mixed spelling names the ordering

Clause-②: no
Metadata-protocol: none

Three spellings of a condition that faults on every row now get the verdict their sibling spellings already get:

- `record.title > 5 && timestamp(record.picked_up_at) > record.amount` at a formula field or a flow condition with no declared outcome published with the text-field `type-mismatch` warning alone. It is now refused under `date-number-ordering` (`-run-may-fail` in a flow), as `record.title > 5 && record.due_date > record.amount` already is. The source never worked: the run faults on the ordering on every row.
- In a flow whose bare names are unproven, `timestamp(record.picked_up_at) > record.amount` took `date-number-ordering-run-may-fail`; it now takes `-run-fails`, as `record.picked_up_at > record.amount` does. A bare number name in the ordering (`timestamp(record.picked_up_at) > amount`) keeps `-run-may-fail`.
- A flow condition that orders a record-root date against a number and then adds to the bare date (`record.due_date > 5 && due_date + 1 > 0`) was refused under `date-arithmetic-run-fails` / `date-text-arithmetic-run-fails`; it now names the ordering the run meets first, `date-number-ordering-run-fails`, as its all-root and all-bare spellings do.

Rewrite such a condition as the refusal says: compare a date with a date (`daysFromNow(n)`, `addDays(d, n)`) or count whole days with `daysBetween(a, b)`.
