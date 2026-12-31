---
'@objectstack/formula': minor
---

fix(formula): a date stored as text is found in a list of dates

Clause-②: no
Metadata-protocol: semantic

A record holds a date as text. `==` and `!=` read that text as a date beside a date, but `in`, and `==` and `!=` between two lists or two maps, did not: there a date was never equal to today or to any other date, without an error. Now they read their members the same way: the text of a date or a date-time beside a date is read as a date, and everything else answers as before.

With `due` today, and `dates` a list that holds today as text:

| Formula | FROM | TO |
|:---|:---|:---|
| `today() in record.dates` | **false** | true |
| `record.due in [today(), addDays(today(), 1)]` | **false** | true |
| `[record.due] == [today()]` | **false** | true |
| `[record.due] != [today()]` | **true** | false |
| `{"due": record.due} == {"due": today()}` | **false** | true |
| `record.stamp in ["2026-06-20"]`, `stamp` handed to the formula as a `Date` of that day | **false** | true |

No formula is refused that was accepted, or the other way round. `record.dates.exists(d, d == today())` answers as before, so a formula that has it needs no change. Text beside text stays a comparison of text. `null`, blank text, text that is no date and a number are still unequal to every date. A date-time is equal to a date only at midnight UTC of that day. `in` a map asks its keys, and a key is not read as a date.

**A condition can decide otherwise than before.** Read each condition that looks for a date with `in`, or compares two lists or maps that hold dates. A validation rule may start or stop refusing a save, a flow may start, stay away or take another branch, a hook with a `condition` may run or not, an assignment rule may pass a record to another entry by its `criteria`, an approval may go to another person where an expression names the approver, a field may be shown, hidden, required (`requiredWhen`) or locked (`readonlyWhen`), and an option may appear or vanish (`visibleWhen`). `publicSharing.eligibility` says which records may be shared by a public link, so more or fewer records may be open that way: read that one first. Sharing rules and row rules do not change, for they run as database filters: `in` with a date the formula computes, and the equality of two lists or maps, are not accepted there, and `record.stamp in ["2026-06-20"]` is, with the answer it always had as a filter.

**No formula loses its answer.** Where the comparison is right now and the part behind it fails on a record, that record keeps the answer it had: `today() in record.dates ? record.bonus + 1 : 2` answers 2 while today is in the list and `bonus` is empty.

**A right answer can turn wrong where the same formula holds a second comparison that is still read wrongly**, because the two no longer cancel each other: a number stored as text beside `==`, `!=` or `in` (write `double(record.score) == 5.0`), or two texts that write one date in two ways (`2026-06-20` and `2026-06-20T00:00:00Z`; write `date(…)` around both).

The package now takes `@marcbachmann/cel-js` `~8.0.0` instead of `^8.0.0`, because this reading rests on parts of it that a later 8.x may change.

A lookup in a list of 1,000 dates takes about a tenth of a millisecond more. One in a list of names, keys or numbers takes as long as before.

**What to do after the upgrade**

- A `formula` field is computed on each read: it is right at once.
- A stored computed field (a field of another type with an `expression`) keeps its wrong value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Add `--apply` to correct them.
- A default value was stored when its record was created, and no command computes it again: set a wrong one by hand.
