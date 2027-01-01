---
"@objectstack/formula": minor
---

fix(formula): a date the formula computes, and a date of a list row, is ordered beside a date

Clause-②: no
Metadata-protocol: semantic

A record holds a date as text. `<`, `<=`, `>` and `>=` between such a text and a date read it as a date only where it was a field read by its name. A date that is known only while the formula runs made the formula fail, though the save had accepted it. `==` read it already. All of these now read it the same way.

Today is 2026-06-20 and `record.start` is `2026-06-19`, `record.due` is empty:

| Formula | Before | Now |
|---|---|---|
| `record.start < today()` | true | true |
| `coalesce(record.due, record.start) < today()` | **fails** | true |
| `(record.open ? record.start : record.due) < today()`, `open` true | **fails** | true |
| `record.visits.exists(v, v.on < today())`, a visit on the day before | **fails** | true |
| `record.visits[record.n].on >= today()`, that visit | **fails** | false |
| `record.stamp < "2026-06-20"`, `stamp` handed to the formula as a `Date` of the day before | **fails** | true |

A formula that fails reads null in a formula field, refuses the save in a validation rule, and stops the run in a flow condition.

No formula is refused that was accepted, or the other way round. Text beside text is still ordered as text, and a number beside a number as a number. `null`, blank text, text that is no date and a number beside a date still fail, so write the guard as before: `record.due != null && record.due < today()`. A date-time is compared by its time: 08:00 of today is later than `today()`.

**A condition that failed can decide now, in either direction.** Read each condition that orders a computed date or a date of a list row. A validation rule that refused every save refuses only what it describes. A flow may run, a hook with a `condition` may run, an assignment rule may match by its `criteria`, a field may be shown, hidden, required (`requiredWhen`) or left open (`readonlyWhen`), and an option may appear (`visibleWhen`). `publicSharing.eligibility` says which records may be shared by a public link. A condition that failed there let no record be shared, and now it lets the records be shared that it describes: read that one first. Sharing rules and row rules do not change, for they run as database filters: these shapes are not accepted there, and `record.stamp < "2026-06-20"` is, with the answer it always had as a filter.

**No answer is lost.** Where a formula fails behind an ordering that is right, the message now names the part that fails, and no longer the ordering before it.

An ordering of a date field beside `today()` takes a tenth of the time it took. A formula that fails on a record behind such a comparison takes about half as long again.

**What to do after the upgrade**

- A `formula` field is computed on each read: it is right at once.
- A stored computed field (a field of another type with an `expression`) keeps its empty value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Add `--apply` to correct them.
