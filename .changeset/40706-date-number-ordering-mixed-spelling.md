---
'@objectstack/formula': patch
---

fix(formula): a flow condition that orders a date against a number by its bare name, or against a bare number field, and then adds to the record-root date's text names the ordering, as its all-root and all-bare spellings do

Clause-②: no
Metadata-protocol: none

A flow condition such as `due_date > 5 && record.due_date + 1 > 0`, or `record.due_date > amount && record.due_date + 1 > 0` with `amount` a number field read by its bare name, was refused under `date-text-arithmetic-run-fails` / `-run-may-fail`. The run faults on the ordering first, and the same condition written in one spelling (`record.due_date > 5 && record.due_date + 1 > 0`, `due_date > 5 && due_date + 1 > 0`) is refused under `date-number-ordering-run-fails` / `-run-may-fail`. The two mixed spellings above now name the ordering. The reverse mix, a record-root ordering followed by arithmetic on the bare name (`record.due_date > 5 && due_date + 1 > 0`), still answers the arithmetic first and is unchanged here. The condition is refused either way, as before; only the code and its sentence change, and nothing that validated before is refused now.
