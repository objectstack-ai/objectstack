---
'@objectstack/formula': patch
---

Clause-②: no
Metadata-protocol: none

fix(formula): a date field's text now meets any Timestamp in an expression, not only one written as a direct call

A date or date-time field's value is its text, and the evaluator coerces that text to its date when the other operand of `-`, `+` or an ordering is a Timestamp. It recognised a Timestamp only when it was written as a direct call such as `now()`. So these flow conditions validated clean and failed on every run, while `now() - record.picked_up_at > duration('1h')` evaluated:

- `(record.status == 'open' ? now() : today()) - record.picked_up_at > duration('1h')`
- `(now() + duration('1h')) - record.picked_up_at > duration('1h')`
- `[now()][0] - record.picked_up_at > duration('1h')`

The evaluator now reads the other operand's value when the expression does not name it a Timestamp, so all of these evaluate, on either side of the operator, under an ordering as under a subtraction. A ternary whose other branch is `null` evaluates on the rows its branch is a Timestamp and still fails where it is `null`. Text that is no date, and an operand that is no Timestamp, still fail as before. Validation already accepted every one of these spellings and is unchanged.
