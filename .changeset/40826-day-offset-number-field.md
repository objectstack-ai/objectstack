---
'@objectstack/formula': minor
'@objectstack/spec': patch
---

fix(formula)!: `daysFromNow(record.amount)` / `daysAgo(record.amount)` over a number field is refused at build

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered day-offset-number-field-refused -->

**BREAKING** accept-set narrowing. No switch restores the old behaviour.

`daysFromNow` and `daysAgo` take a whole number of days (they are declared `(int)`). Handed a number-valued field (`number`, `currency`, `percent`, `rating`, `slider`, `progress`, `summary`), the call validated clean at every site and faulted on every row: the run hands such a field over as a double, a whole value included, and no overload takes one. A formula field read null, a fail-closed rule refused every write, an advisory rule was skipped, and a flow condition failed the run. The literal spelling `daysFromNow(1.5)` was already refused as invalid CEL.

**Now:** the field spelling is refused with the error `day-offset-number-field`, which names both rewrites. Judged at the record-scoped sites (formula field, validation rule, field and option conditions, action conditions, hook condition) on `record.FIELD` / `previous.FIELD`, and in the conditions of a flow that runs on a row of the object (a record trigger or a time-relative sweep of it), bare `FIELD` included.

**Unchanged:** an int literal (`daysFromNow(30)`), an expression over the field (`daysFromNow(record.amount + 1)`), a flow with no record trigger, and a sharing rule condition (compiled to a query filter, never evaluated as CEL).

Fix, one of:

| From | To |
|:---|:---|
| `daysFromNow(record.amount)` | `daysFromNow(int(record.amount))` or `addDays(today(), record.amount)` |
| `daysAgo(record.amount)` | `daysAgo(int(record.amount))` or `addDays(today(), -record.amount)` |

Both drop any fraction of a day (`int()` and `addDays` truncate toward zero).
