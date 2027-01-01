---
"@objectstack/formula": minor
"@objectstack/spec": minor
---

fix(formula)!: a formula field that subtracts a date the formula computes is refused at the save

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered formula-computed-date-subtraction-refused -->

One date minus another gives a length of time, and no field holds one. The save refuses `today() - record.start` as a formula for that reason. Where the formula computes one of the dates it accepted the same subtraction, and the field had no value on any record.

| Formula of a field | Before | Now |
|---|---|---|
| `today() - record.start` | refused | refused |
| `today() - coalesce(record.due, record.start)` | **accepted, never a value** | refused, `date-duration-value` |
| `coalesce(record.due, record.start) - coalesce(record.end, record.start)` | **accepted, never a value** | refused, `date-text-arithmetic` |

**BREAKING** for a formula field, or a stored computed field, whose whole value is such a subtraction. `os validate`, `os build` and the metadata publish door now refuse it. No refused formula had a value on any record: it read `null` or `{}`.

- The date can be computed by `coalesce`, by a `? :` with a `null` in it, by a list and an index, or by `map`, `filter` and `cel.bind`.
- A `? :` is refused too where each branch is such a subtraction or `null`, also with a plain field: `record.due == null ? null : today() - record.due`. With a branch that has a value, a number or a text, it is accepted as before.

The fix: count the days.

- FROM `today() - coalesce(record.due, record.start)` TO `daysBetween(coalesce(record.due, record.start), today())`
- FROM `record.due == null ? null : today() - record.due` TO `record.due == null ? null : daysBetween(record.due, today())`
- For hours: `(now() - datetime(coalesce(record.due, record.start))).getHours()`

A condition that compares the difference, `today() - coalesce(record.due, record.start) > duration("72h")`, is accepted as before.

An object already stored with such a formula still loads, and its next save is refused until the formula changes. To find these formulas, read the records:

- A formula field that reads `null` has a line in the server log, `formula field '…' on '…' could not be evaluated`, which names the subtraction.
- A formula field that reads `{}` has no line in the log. `record.due == null ? null : today() - record.due` is one: look for the `{}`.
- A stored computed field (a field of another type with an `expression`) that makes a length of time refuses the save of the record, as before: `expected a string, received an object`.

The note on computed dates in this release says that the save does not see `today() - coalesce(record.due, record.start)`. This change replaces that sentence: the save sees it in both orders.
