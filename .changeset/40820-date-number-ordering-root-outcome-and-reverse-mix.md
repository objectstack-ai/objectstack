---
'@objectstack/formula': patch
---

fix(formula): a `timestamp()` call ordered against a number field read through record roots takes the record-root outcome, and the reverse mixed spelling names the ordering

Clause-②: no
Metadata-protocol: none

Two spellings of a flow condition that faults on every row now get the verdict their sibling spellings already get. Both were refused before and are refused now; only the code and its sentence change:

- In a flow whose bare names are unproven, `timestamp(record.picked_up_at) > record.amount` took `date-number-ordering-run-may-fail`; it now takes `-run-fails`, as `record.picked_up_at > record.amount` does. A bare number name in the ordering (`timestamp(record.picked_up_at) > amount`) keeps `-run-may-fail`.
- A flow condition that orders a record-root date against a number and then adds to the bare date (`record.due_date > 5 && due_date + 1 > 0`) was refused under `date-arithmetic-run-fails`; it now names the ordering the run meets first, `date-number-ordering-run-fails`, as its all-root and all-bare spellings do.

Rewrite such a condition as the refusal says: compare a date with a date (`daysFromNow(n)`, `addDays(d, n)`) or count whole days with `daysBetween(a, b)`.
