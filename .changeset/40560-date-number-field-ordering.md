---
'@objectstack/formula': minor
---

fix(formula)!: a flow condition that orders a date against a number field takes the date-number finding

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered flow-condition-date-number-ordering-refused) that entry registers a flow condition ordering a date or datetime field against a number as refused under date-number-ordering-run-fails or -run-may-fail in every spelling; this change serves that same finding where the number is a number field, or an expression over one, rather than a literal, so the entry's surface, replacement and acceptance criteria are this change's -->

**BREAKING** accept-set narrowing, in flow conditions only. No switch restores the old behaviour.

A flow condition that orders a `date` or `datetime` field against a number faults on every run: the run holds the date as its text and a number field as a number, and no overload orders the one against the other. With a number literal (`record.due_date > 5`) the condition was already refused. With a number FIELD as the counterpart (a `number`, `currency`, `percent`, `rating`, `slider`, `progress` or `summary` field) it validated clean at every site:

- `record.due_date > record.amount`, `record.amount < record.due_date`, `record['due_date'] > record['amount']`, the bare `due_date > amount`, and a datetime field (`record.picked_up_at > record.score`)
- an expression over a number field: `record.due_date > record.amount * 2`, `record.due_date > record.amount + record.qty`, and a ternary pairing the field with an int literal (`record.due_date > (record.done ? record.amount : 0)`)
- a duration ordered against a number field: `duration('1h') > record.amount`
- the same behind a shape the run answers (`record.due_date < '2026-01-01' && record.due_date > record.amount`), behind a null guard (`record.amount != null && …`), and in a macro over the date field (`[record.due_date].exists(d, d > record.amount)`)

**Now:** each takes the finding the number literal takes in its place, with its code, grade, operator and field:

| Site | Before | Now |
|:---|:---|:---|
| record-triggered flow, time-relative sweep | clean | error `date-number-ordering-run-fails` |
| flow with no declared outcome | clean | error `date-number-ordering-run-may-fail` |
| flow whose bare names are unproven | clean | error `date-number-ordering-run-fails` for a `record.FIELD` read, `-run-may-fail` for a bare name |

A source already refused for date arithmetic written after the ordering (`record.due_date > record.amount && record.due_date + 1 > 0`, `… && record.due_date - record.borrow_date > duration('1h')`) now takes the date-number finding instead, as `record.due_date > 5 && …` does; the grade does not change.

**Unchanged:** a date ordered against a select field (its option value may be text), an equality of a date and a number field (the run answers it), a number field ordered against a number, `daysBetween(a, b)` ordered against a number field, and a text field ordered against a number field all keep their answers. A bare name that a flow variable holds is not the field and is not judged. A stored flow with such a condition still registers: conditions are judged as advisories there.

**Record scope** is covered by the change for #40542, which ships in the same release. At a formula field, a validation rule and every other record-scoped site, `record.due_date > record.amount` and `record.due_date > 5` are refused there too, under `date-number-ordering`, `-fail-closed` and `-fail-open`.

Fix: write the date side as a span in days or compare a date with a date: `daysBetween(record.due_date, today()) > record.amount`, `record.due_date < addDays(today(), record.amount)`.
