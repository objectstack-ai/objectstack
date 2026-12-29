---
'@objectstack/formula': minor
---

fix(formula)!: a formula under a condition is computed with the brackets, digits and characters its author wrote

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered record-site-date-number-ordering-refused formula-date-subtraction-refused flow-condition-date-number-ordering-refused flow-condition-record-date-arithmetic-refused validation-type-mismatch-refused flow-record-read-and-decision-type-mismatch-refused) those entries register these refusals and their rewrites: a date ordered against a number, arithmetic on a date, a text or yes/no field against a number; this change adds no rule and no code, it makes the same check read such an expression with its brackets when the expression is rewritten, where it read another formula before -->

**BREAKING** accept-set narrowing of `os validate`, `os build` and the save and publish doors, for an expression the engine rewrites. No switch restores the old behaviour.

The engine rewrites some formulas before it checks and runs them: `condition ? value : null`, `has()` over an indexed value and, when it runs them, a date field compared with `today()` or another date, and an operand stored as text. The rewritten text lost brackets, so the formula answered another value with no error. With total 100, paid 50 and refund 20, `record.total > 0 ? record.total - (record.paid - record.refund) : null` answered 30; it answers 70 now, as the formula always did without the condition.

**Answers that change**, in a rewritten formula only:

- **Brackets** to the right of a minus (`a - (b - c)`, `a - (b + c)`) or of a `%`, around a comparison to the right of a comparison (`a == (b == c)`), and around a condition after a leading minus sign (`-(a ? b : c)`).
- **Decimals of more than 9 digits**: `0.12345678901234` was rounded to 9 digits, and `0.0000000001` became `0`.
- **Very large and very small numbers** such as `1e30`: the formula failed and gave no value.
- **An emoji** in a text: the formula failed and gave no value.

A condition that is rewritten changes in the same way, so it can decide otherwise than before: a validation rule, a flow condition, a visibility rule, and two conditions that govern access, the `readonlyWhen` of a field and the `publicSharing.eligibility` that says which records may be shared by a public link. `printCelAst` prints a tree with these brackets, digits and characters, and answers `null` for a stored bytes value outside 0 to 255.

**Some formulas are refused that passed before.** The check that knows the field types read the text without its brackets too. It reads the formula as written now, and refuses under a condition what it refuses without one. The author sees the same finding in both places:

| Finding | Refused now | Write instead |
|:---|:---|:---|
| `date-number-ordering`: a date ordered against a number | `record.p > 1 ? record.t < (record.t < record.d) : null` | the days between two dates: `record.p > 1 ? record.t < daysBetween(record.d, today()) : null` |
| `date-arithmetic`: a number added to or taken from a date | `record.p > 1 ? record.d + (record.d - record.t) : null` | a shifted date: `record.p > 1 ? addDays(record.d, -record.t) : null` |
| `date-text-arithmetic`: a date in a sum or difference with a yes/no, a text or another date | `record.p > 1 ? record.flag + (record.flag - record.d) : null` | the yes/no as a condition: `record.p > 1 && record.flag ? daysBetween(record.d, today()) : null` |
| `type-mismatch`, in a validation rule, a hook condition or a flow condition: a text or yes/no field against a number | `record.p > 1 ? record.s > (record.s > record.t) : null` | the text as a number: `record.p > 1 ? double(record.s) > record.t : null` |

(`p` and `t` are number fields, `flag` a yes/no field, `d` a date field, `s` a text field.) In a rule or a flow condition the codes carry their usual endings, such as `-fail-closed`.

How often, measured with generated formulas: this typed check refuses 272 of 18,029 formula fields it accepted before, each one also refused without its condition, before this change too. The check without field types (`celEngine.compile`) refuses none. None of the 272 had an answer on a record in its stored form. In a wider set, 26 runs had an answer before, on records that hold a Date object, or a number stored as text. In a validation rule 76 of 12,113 are refused, and 3 of those had an answer on a stored record: a date or date-time compared with its own comparison with a yes/no, such as `record.p > 1 ? record.at > (record.at > record.flag) : null`. Write the yes/no as a condition and compare the date with a date instead: `record.p > 1 && record.flag && record.at > now()`.

**A fault instead of an answer.** A formula that has no answer for a record as it is written, and got one only because brackets were lost, now fails on that record and gives no value, as it does without its condition. A record saved while its stored formula fails stores no value there. Five conditions refuse when they fail, until they are rewritten: a validation rule of severity `error` and the `requiredWhen` of a field each refuse every save of that record, a `readonlyWhen` refuses each save that writes its field, the `visibleWhen` of an option refuses each save that writes that option, and a `publicSharing.eligibility` refuses a new link for that record and no longer opens an existing one. One such save still passes: a system write with no user, for an option whose condition reads the user.

**Kept for now, with a warning.** Two kinds of formula keep the text they ran as, and so the answer they gave: one the check without field types refuses as written (`record.ok ? -(record.a > record.b) : null`), and one with brackets nested about 30 deep. Such a formula writes one warning to the log, with the formula and the text it runs as.

**What to do after the upgrade**

- Run `os validate`, and rewrite each formula it names as in the table above.
- A `formula` field is computed on each read: it is right at once.
- A stored computed field (a field of another type with an `expression`) keeps its old value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Run `os migrate stored-expressions --changed --apply` to correct them; it asks first, so add `--yes` where there is no terminal. Without `--changed` the command only names how many differ. An expression that reads the clock (`now()`, `today()`) always differs, and is computed at the time of the run; leave it out by naming the others, in one run for each field: `--field` names one field of one `--object`.
- A roll-up over such a field is corrected by the same run, which writes each record.
- The run lists, and does not write, a record on which one of its stored formulas fails. Correct that formula, then run it again.
- A default value was stored when its record was created, and no command computes it again. Correct those records by hand.
