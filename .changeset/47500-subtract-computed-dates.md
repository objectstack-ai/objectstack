---
"@objectstack/formula": minor
---

fix(formula): a date the formula computes, and a date of a list row, is subtracted from a date

Clause-②: no
Metadata-protocol: semantic

A record holds a date as text. `-` between such a text and a date read it as a date only where it was a field read by its name. With a date that is known only while the formula runs the formula failed, though the save had accepted it in a condition. `==` and the orderings read it already. Now `-` reads it the same way, in either order, and gives what the field itself gives: a duration.

Today is 2026-06-20 and `record.start` is `2026-06-10`, `record.due` is empty:

| Formula | Before | Now |
|---|---|---|
| `today() - record.start > duration("72h")` | true | true |
| `today() - coalesce(record.due, record.start) > duration("72h")` | **fails** | true |
| `(coalesce(record.due, record.start) - today()).getHours()` | **fails** | -240 |
| `record.visits.exists(v, today() - v.on > duration("72h"))`, a visit on that day | **fails** | true |

A formula that fails reads null in a formula field, refuses the save in a validation rule, and stops the run in a flow condition.

No formula is refused that was accepted, or the other way round. `null`, blank text, text that is no date and a number beside a date still fail, so ask first: `record.due != null && today() - record.due > duration("72h")`. A computed date minus another one fails where both are text, as two fields do: use `daysBetween(a, b)`. So does a computed date with `+` or `-` and a duration: use `addDays(d, n)`. Text plus text is still joined.

**A condition that failed can decide now, in either direction.** Read each condition that subtracts a computed date or a date of a list row. A validation rule that refused every save refuses only what it describes. A flow may run, a hook with a `condition` may run, an assignment rule may match by its `criteria`, a field may be shown, hidden, required (`requiredWhen`) or left open (`readonlyWhen`), and an option may appear (`visibleWhen`). `publicSharing.eligibility` says which records may be shared by a public link. A condition that failed there let no record be shared, and now it lets the records be shared that it describes: read that one first. Sharing rules and row rules do not change, for they run as database filters, and these shapes are not accepted there.

**No answer is lost.** Where a formula fails behind a subtraction that is right, the message now names the part that fails, and no longer the subtraction before it. Where a row fell back to an older, wrong `==` after such a failure, its answer changes to the right one.

**What to do after the upgrade**

- **Look first for a stored computed field (a field of another type with an `expression`) whose whole expression is `today() - coalesce(record.due, record.start)` or another date minus a computed date.** It stored an empty value with a line in the server log. Now a text, number or date field refuses every save of its record, a new one or an edit (`v must be a number`), on each record that has the date, and a JSON field stores `{}`. Write `daysBetween(coalesce(record.due, record.start), today())` in a number field. `os migrate stored-expressions --apply` fails on those records too, writes nothing there, and names them.
- A `formula` field holds no duration. The save refuses `coalesce(record.due, record.start) - today()` as the whole formula, but it does not see the other order, `today() - coalesce(record.due, record.start)`. Such a field read null and reads `{}` now, as with a field read by its name. Write `daysBetween(coalesce(record.due, record.start), today())`.
- A `formula` field is computed on each read: it is right at once.
- A stored computed field (a field of another type with an `expression`) keeps its empty value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Add `--apply` to correct them.
