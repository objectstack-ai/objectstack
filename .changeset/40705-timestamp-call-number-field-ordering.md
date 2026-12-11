---
'@objectstack/formula': minor
'@objectstack/spec': patch
---

fix(formula)!: `timestamp(record.x) > record.amount` is refused at every site, as the date-number ordering is

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered timestamp-call-number-field-ordering-refused -->

**BREAKING** accept-set narrowing. No switch restores the old behaviour.

A `datetime` field read through `timestamp()` and ordered against a number field validated clean at every site, and faulted on every row. Examples: `timestamp(record.picked_up_at) > record.amount`, `record.amount < timestamp(record.picked_up_at)`, `timestamp(string(record.picked_up_at)) > record.amount`. The type check declares a datetime field a Timestamp, and `timestamp()` has no Timestamp overload, so the check stopped at that call and never reached the ordering. The run hands `timestamp()` the field's text, gets a Timestamp, and no overload orders a Timestamp against a number. The literal spelling `timestamp(record.picked_up_at) > 5` was already refused as invalid CEL.

**Now:** the field spelling takes the same code that `record.picked_up_at > record.amount` takes at each site:

| Site | Now |
|:---|:---|
| formula field and the other sites where the fault reads null | error `date-number-ordering` |
| error validation, `requiredWhen` / `readonlyWhen`, option `visibleWhen`, hook condition | error `date-number-ordering-fail-closed` |
| warning / info validation | error `date-number-ordering-fail-open` |
| sharing rule condition | error `date-number-ordering`. The message says that a query filter cannot lower the call, so the rule cannot be enforced as written. |
| flow condition | error `date-number-ordering-run-fails` / `-run-may-fail` |

No date field is typed where this ordering is found, so the finding carries no `reference` and its message says "orders a date".

**Unchanged:** `timestamp()` against a timestamp, a date text or `now()` (`timestamp(record.picked_up_at) > timestamp(record.start_at)`), equality with a number field, and `timestamp()` over a date-only field, which keeps its `date-text-call` refusal.

Fix: compare the instant with an instant, `timestamp(record.picked_up_at) > timestamp(record.start_at)`, or use `daysBetween(record.picked_up_at, today()) > record.amount` for a span in whole days. At a sharing rule, compare the field itself with a date written as text: `record.picked_up_at > '2026-01-01T00:00:00Z'`.
