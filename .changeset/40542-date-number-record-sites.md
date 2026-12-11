---
'@objectstack/formula': minor
'@objectstack/spec': patch
---

fix(formula)!: a date ordered against a number, or in arithmetic with a number field, is refused at every record site

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered record-site-date-number-ordering-refused -->

**BREAKING** accept-set narrowing. No switch restores the old behaviour.

At every record-scoped site, these validated clean and then faulted on every row. The record-scoped sites are a formula field, a validation rule (any severity), a field's `requiredWhen` / `readonlyWhen` / `visibleWhen` / `uiReadonlyWhen` / `settledWhen`, an option `visibleWhen`, a field `conditionalFormatting` condition, a field group `visibleWhen`, the object `uiReadonlyWhen`, an action `visible` / `disabled` / `pressed` and its notice `visible`, and a hook condition. A sharing rule condition never runs as CEL; it went wrong in a different way, described below. The evaluator holds a `date` field as its `YYYY-MM-DD` text and a `datetime` field as its ISO-8601 instant, and no overload orders that text against a number or adds a number to it:

- a date ordered against a number literal or a number field: `record.due_date > 5`, `record.due_date > record.amount`, `record.amount < record.due_date`, `record.due_date > record.amount * 2`, `record['due_date'] > 5`, and `today() > record.amount`
- the same next to a shape the run answers: `record.due_date < '2026-01-01' && record.due_date > 5` used to get `date-text-ordering`, whose message said the comparison "does not fault"
- date arithmetic with a number field: `record.due_date + record.amount > 0`, `record.due_date - record.amount`. This is now refused in flow conditions too.

**Now:**

| Site | Ordering | Arithmetic with a number field |
|:---|:---|:---|
| formula field; field `visibleWhen` / `uiReadonlyWhen` / `settledWhen`, `conditionalFormatting`, field group `visibleWhen`, object `uiReadonlyWhen`, action `visible` / `disabled` / `pressed`, action notice `visible` (the fault reads null) | error `date-number-ordering` | error `date-arithmetic` |
| sharing rule condition (compiles to a query filter) | error `date-number-ordering`, whose message names what the filter does instead and prescribes a date written as text (`record.due_date > '2026-01-01'`) | (refused already: a filter does not compile `+` / `-`) |
| error validation, `requiredWhen` / `readonlyWhen`, option `visibleWhen`, hook condition (the write is refused) | error `date-number-ordering-fail-closed` | error `date-arithmetic-fail-closed` |
| warning / info validation (the rule is skipped) | error `date-number-ordering-fail-open` | error `date-arithmetic-fail-open` |
| flow condition | unchanged (`date-number-ordering-run-fails` / `-run-may-fail`) | error `date-arithmetic-run-fails` / `-run-may-fail` |

In a flow condition, `record.due_date + record.amount > 0` and `due_date + record.amount > 0` used to get `date-number-ordering-*` naming `>`. They now get `date-arithmetic-*` naming the `+` that the run faults on, at the same grade. `due_date > record.amount` now names `due_date` as its `reference`. Where no date field is written (`today() > record.amount`), the message says "orders a date", not "a date field".

A sharing rule condition never runs as CEL: `record.due_date > 5` compiles to the filter `{ due_date: { $gt: 5 } }`, and the driver reads a number compared with a date column as epoch milliseconds. A small number such as `5` is read as 1 January 1970, so `>` matched every row dated after it and `<` every row dated before it. A number field there (`record.due_date < record.amount`) compiles to a comparison of two columns stored as different classes, which the SQL driver refuses when the rule runs, and `os validate` already refused it as a cross-class comparison.

**Unchanged:** a date ordered against a date or a date text, equality between a date and a number, `daysBetween(…)` ordered against a number field, `addDays(today(), int(record.amount))`, a number ordered against a number, and `dyn(…)` on either side all keep their answers. A text field ordered against a date keeps `date-text-ordering`.

Fix: write the span in days, or compare a date with a date: `daysBetween(record.due_date, today()) > record.amount`, or `record.due_date < addDays(today(), int(record.amount))`.
