---
'@objectstack/formula': minor
'@objectstack/lint': patch
'@objectstack/spec': patch
---

fix(formula)!: a date, a moment or a length of time beside an operand CEL has no operation for is refused at build and at publish

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered datetime-arithmetic-without-overload-refused -->

**BREAKING** accept-set narrowing. No switch restores the old behaviour.

But for one shape named below, these validated clean at every site and then faulted on every row that reached them, whether the row held the date as text, as an instant or as null:

- a length of time ordered against a moment: `now() - record.start_at < now()`
- a sum of two date fields ordered against a number, a moment or a length of time: `record.start_at + record.end_at > 5`. The evaluator holds a date field as its text, so `+` joins the two texts
- a date field ordered against a length of time: `record.start_at > duration('1h')`
- a label that reads a date field, joined to a number: `'Due ' + record.due + ' ' + record.amount`
- arithmetic over any of these (`(record.start_at + record.end_at) - now()`)

They are now an error at every site the type check reads: a formula field, a validation rule, a field's or option's condition, an action's `visible` / `disabled` / `pressed`, a hook condition, a sharing rule condition and a flow condition (a warning on a flow node condition that nothing reads). The refusal's message names the operand types (`google.protobuf.Duration < google.protobuf.Timestamp`), and its code says what the fault does at that site: `date-operand-mismatch`, `-fail-closed`, `-fail-open`, `-run-fails` or `-run-may-fail`. These five codes join `EXPRESSION_REFUSAL_CODES`.

The shape is refused behind a guard and in a branch too (`record.done && now() - record.start_at < now()`): no row that reaches the operator gets an answer. A condition where `&&`, `||` or `? :` decided without that operator answered on those rows until now, and is refused.

One shape is refused though some rows answered it: a `? :` whose branches are both dates, one of them a sum, plus or minus a length of time, such as `(record.done ? record.start_at + record.end_at : record.start_at) + duration('1h')`. A row that holds the date as an instant (a MongoDB read, a server-side write) answered in the other branch.

**Unchanged:** a length of time against a length of time, a date against a date, equality and `in` between any two types, and an operand whose type is not known (`dyn(...)`, a lookup, a flow variable). A shape another date check already refused keeps its code and message. A flow already stored still registers at boot, with the finding logged.

Fix: compare a length of time with a length of time, count whole days, or compare a date with a date.

| Refused | Write |
|:---|:---|
| `now() - record.start_at < now()` | `now() - record.start_at > duration('24h')`, or `record.start_at < addDays(now(), -1)` |
| `record.start_at + record.end_at > 5` | `daysBetween(record.start_at, record.end_at) > 5` |
| `'Due ' + record.due + ' ' + record.amount` | `'Due ' + record.due + ' ' + string(record.amount)` |
