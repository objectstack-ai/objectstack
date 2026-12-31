---
'@objectstack/formula': minor
---

fix(formula): a date in a list row, and a date the formula computes, is equal to today on the day itself

Clause-②: no
Metadata-protocol: semantic

A record holds a date as text. `==` and `!=` read that text as a date where the formula names a field of the record, but not where the value is known only while the formula runs: under the name that `exists`, `all`, `filter` or `cel.bind` gives a value, and behind `coalesce(…)`, a condition or an index that is itself a field. There a date was never equal to today or to any other date, without an error. The comparison now looks at the two values: the text of a date or a date-time beside a date is read as a date, and everything else answers as before.

With `due` today, on the record and on one of its tasks, and `position` naming that task:

| Formula | FROM | TO |
|:---|:---|:---|
| `record.tasks.exists(t, t.due == today())` | **false** | true |
| `record.tasks.all(t, t.due != today())` | **true** | false |
| `record.tasks.filter(t, t.due == today()).size()` | **0** | 1 |
| `coalesce(record.due, record.start) == today()` | **false** | true |
| `record.tasks[record.position].due == today()` | **false** | true |
| `record.stamp == "2026-06-20"`, `stamp` handed to the formula as a `Date` of that day | **false** | true |

No formula is refused that was accepted, or the other way round. `date(t.due) == today()` answers as before, so a formula that has it needs no change. Text beside text stays a comparison of text. `null`, blank text, text that is no date and a number are still unequal to every date. A date-time is equal to a date only at midnight UTC of that day, as in `record.due == today()`.

**A condition can decide otherwise than before.** Read each condition that compares with `==` or `!=` a date of a list row, a computed date, or a field that holds a `Date` with a date you wrote as text. A validation rule may start or stop refusing a save, a flow may start, stay away or take another branch, a hook with a `condition` may run or not, an assignment rule may pass a record to another entry by its `criteria`, an approval may go to another person where an expression names the approver, a field may be shown, hidden, required (`requiredWhen`) or locked (`readonlyWhen`), and an option may appear or vanish (`visibleWhen`). `publicSharing.eligibility` says which records may be shared by a public link, so more or fewer records may be open that way: read that one first. Sharing rules and row rules do not change, for they run as database filters: a date of a list row and a computed date are not accepted there, and `record.stamp == "2026-06-20"` is, with the answer it always had as a filter.

**No formula loses its answer.** Where the comparison is right now and the part behind it fails on a record, that record keeps the answer it had: `record.tasks.exists(t, t.due == today()) ? record.bonus + 1 : 2` answers 2 while a task is due today and `bonus` is empty.

**A right answer can turn wrong where the same formula holds a second comparison that is still read wrongly**, because the two no longer cancel each other. One is a number stored as text beside `==`, `!=` or `in`: write `double(record.score) == 5.0`. A date stored as text beside `in`, such as `today() in record.dates`, is read rightly too: see the note on a date in a list of dates in this release.

**What to do after the upgrade**

- A `formula` field is computed on each read: it is right at once.
- A stored computed field (a field of another type with an `expression`) keeps its wrong value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Add `--apply` to correct them.
- A default value was stored when its record was created, and no command computes it again: set a wrong one by hand.
