---
'@objectstack/formula': patch
---

fix(formula): a formula under a condition is computed with the brackets, digits and characters its author wrote

Clause-②: yes
Metadata-protocol: none

The engine rewrites some formulas before it runs them: `condition ? value : null`, a date field compared with `today()` or another date, `has()` over an indexed value, and an operand stored as text. The rewritten text lost brackets, so the formula answered another value with no error. With total 100, paid 50 and refund 20, `record.total > 0 ? record.total - (record.paid - record.refund) : null` answered 30; it answers 70 now, as the formula always did without the condition.

**Answers that change**, in a rewritten formula only:

- **Brackets** to the right of a minus (`a - (b - c)`, `a - (b + c)`) or of a `%`, around a comparison to the right of a comparison (`a == (b == c)`), and around a condition after a leading minus sign (`-(a ? b : c)`).
- **Decimals of more than 9 digits**: `0.12345678901234` was rounded to 9 digits, and `0.0000000001` became `0`.
- **Very large and very small numbers** such as `1e30`: the formula failed and gave no value.
- **An emoji** in a text: the formula failed and gave no value.

A formula that has no answer for a record as it is written, and got one only because brackets were lost, now fails on that record and gives no value, as it does without its condition. In one such case the answer from before was right: two whole numbers written into a nested sum, such as `1 + (1 + record.x)`. Write `2 + record.x`, or `1.0 + (1.0 + record.x)`. A record saved while its stored formula fails stores no value there.

**No formula is refused that was accepted.** Two kinds keep the text they ran as, and so the answer they gave: one with no meaning as written (`record.ok ? -(record.a > record.b) : null`), and one with brackets nested about 30 deep. Such a formula writes one warning to the log, with the formula and the text it runs as.

**What to do after the upgrade**

- A `formula` field is computed on each read: it is right at once.
- A stored computed field (a field of another type with an `expression`) keeps its old value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Run `os migrate stored-expressions --changed --apply` to correct them. Without `--changed` the command only names how many differ. An expression that reads the clock (`now()`, `today()`) always differs, and is computed at the time of the run; leave it out by naming the others with `--object` and `--field`.
- A roll-up over such a field is corrected by the same run, which writes each record.
- The run lists, and does not write, a record on which one of its stored formulas fails. Correct that formula, then run it again.
- A default value was stored when its record was created, and no command computes it again. Correct those records by hand.
