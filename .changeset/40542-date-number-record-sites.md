---
'@objectstack/formula': minor
'@objectstack/spec': patch
---

fix(formula)!: a date ordered against a number, or in arithmetic with a number field, is refused at every record site

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered record-site-date-number-ordering-refused -->

**BREAKING** accept-set narrowing. No switch restores the old behaviour.

At a formula field, a validation rule (any severity), `requiredWhen` / `readonlyWhen`, an option `visibleWhen` and a hook condition, these validated clean and then faulted on every row. The evaluator holds a `date` field as its `YYYY-MM-DD` text and a `datetime` field as its ISO-8601 instant, and no overload orders that text against a number or adds a number to it:

- a date ordered against a number literal or a number field: `record.due_date > 5`, `record.due_date > record.amount`, `record.amount < record.due_date`, `record.due_date > record.amount * 2`, `record['due_date'] > 5`, and `today() > record.amount`
- the same next to a shape the run answers: `record.due_date < '2026-01-01' && record.due_date > 5` used to get `date-text-ordering`, whose message said the comparison "does not fault"
- date arithmetic with a number field: `record.due_date + record.amount > 0`, `record.due_date - record.amount`. This is now refused in flow conditions too.

**Now:**

| Site | Ordering | Arithmetic with a number field |
|:---|:---|:---|
| formula field (the fault reads null) | error `date-number-ordering` | error `date-arithmetic` |
| error validation, `requiredWhen` / `readonlyWhen`, option `visibleWhen`, hook condition (the write is refused) | error `date-number-ordering-fail-closed` | error `date-arithmetic-fail-closed` |
| warning / info validation (the rule is skipped) | error `date-number-ordering-fail-open` | error `date-arithmetic-fail-open` |
| flow condition | unchanged (`date-number-ordering-run-fails` / `-run-may-fail`) | error `date-arithmetic-run-fails` / `-run-may-fail` |

In a flow condition, `record.due_date + record.amount > 0` and `due_date + record.amount > 0` used to get `date-number-ordering-*` naming `>`. They now get `date-arithmetic-*` naming the `+` that the run faults on, at the same grade. `due_date > record.amount` now names `due_date` as its `reference`. Where no date field is written (`today() > record.amount`), the message says "orders a date", not "a date field".

**Unchanged:** a date ordered against a date or a date text, equality between a date and a number, `daysBetween(…)` ordered against a number field, `addDays(today(), int(record.amount))`, a number ordered against a number, and `dyn(…)` on either side all keep their answers. A text field ordered against a date keeps `date-text-ordering`.

Fix: write the span in days, or compare a date with a date: `daysBetween(record.due_date, today()) > record.amount`, or `record.due_date < addDays(today(), int(record.amount))`.
