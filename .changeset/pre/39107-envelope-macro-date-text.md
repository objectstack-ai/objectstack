---
'@objectstack/formula': minor
'@objectstack/lint': minor
'@objectstack/service-automation': minor
'@objectstack/spec': minor
---

fix(formula): a macro over a date read no longer hides a date-text fault in a flow value envelope at validate and publish

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered flow-value-envelope-macro-date-read-date-text-fault-refused -->

A flow value envelope (an `assignment` value, a `create_record` / `update_record` `fields.*` value) on a record-triggered flow is checked for the date-text faults: a date field handed to a call that does not take its text, or arithmetic on that text. The check stood down where the type check found a mismatch, and a macro over a date read (`[record.due_date].exists(d, d > '2026-01-01')`) showed a mismatch the run never meets. So these values validated clean and failed the run on every row where the macro answered true:

- `[record.due_date].exists(d, d > '2026-01-01') ? isoDate(record.picked_up_at) : 'x'`
- `[record.due_date].exists(d, d > '2026-01-01') && record.due_date - record.borrow_date > duration('1h')`

- **Now:** `os validate`, `os build` and the metadata publish door type the macro variable as an element of its list, and refuse each value as `date-text-call-value-run-may-fail` or `date-text-arithmetic-value-run-may-fail`, naming the field and the `date(...)` rewrite. New in `@objectstack/formula`: the `ExprSchemaHint.flowValueEnvelopeWriteDoor` key, which the write doors set.
- **Stored flows:** a flow stored with such a value still loads. `registerFlow` registers it as before and logs the verdict as a warning, naming the flow, the node and the value. The value keeps failing at that step until the flow is rewritten and published.
- **Not refused:** the macro alone, the same value with the date field parsed first, and every value the check already refused or passed.

Fix: parse the date field before the call or the arithmetic: `isoDate(record.picked_up_at)` → `isoDate(date(record.picked_up_at))`; for a span in whole days, `record.due_date - record.borrow_date` → `daysBetween(record.borrow_date, record.due_date)`.
