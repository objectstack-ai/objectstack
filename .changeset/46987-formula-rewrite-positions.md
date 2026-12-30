---
'@objectstack/formula': minor
---

fix(formula): a date or a number stored as text is compared rightly under `!`, inside a call and under a condition

Clause-②: yes (widening)
Metadata-protocol: semantic

A record holds a date as text, and often a number too. The engine turned that text into a date or a number for `record.due == today()` and `record.score + 1`, but not where the same comparison stood under `!`, under a minus sign, inside a call such as `string(…)` or `max(…)`, in a map, in the body of `exists` or `all`, or in a branch beside `null`. There a date was never equal to today, without any error, and a number stored as text had no answer. It is the same everywhere now.

With `due` today, `start` in the future and `score` stored as `'5.0'`:

| Formula | Before | Now |
|:---|:---|:---|
| `!(record.due == today())` | **true** | false |
| `string(record.due == today())` | **`"false"`** | `"true"` |
| `!(record.due == previous.due)`, the date unchanged | **true** | false |
| `record.count > 1 ? record.start > now() : null` | no value | true |
| `record.count > 1 ? record.score + 1 : null` | no value | 6 |
| `!(record.score > 4)` | no value | false |

**A condition inside a condition is accepted.** `os validate` and the save and publish doors refused `record.a > 1 ? (record.a > 2 ? 5 : null) : null` with "Ternary branches must have the same type", and `!has(record.rows[0].name)` with "has() invalid argument". Both pass now, and they answer.

**A condition can decide otherwise than before.** Read each condition that compares a date with `==` or `!=` at one of these places, most often under `!`. A validation rule may start or stop refusing a save, a flow may start or stay away, a field may be shown, hidden, required (`requiredWhen`) or locked (`readonlyWhen`), and an option may appear or vanish (`visibleWhen`). `publicSharing.eligibility` says which records may be shared by a public link, so read that one first. A condition that failed on such a record, and so took the outcome its place gives to an error, answers now.

**No formula loses its answer, and no right answer changes.** An empty date or number behaves as before, and so does a guard such as `record.due != null && …`. One limit: where the comparison is right now and the part behind it fails on a record, that record keeps the answer it had. `!(record.due == today()) ? 2 : record.bonus + 1` answers 2 while `due` is today and `bonus` is empty. A formula that fails on a record takes up to about 50 microseconds to say so, where it took about 20.

**What to do after the upgrade**

- A `formula` field is computed on each read: it is right at once.
- A stored computed field (a field of another type with an `expression`) keeps its empty or wrong value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Run `os migrate stored-expressions --changed --apply` to correct them; it asks first, so add `--yes` where there is no terminal. The roll-ups over them are corrected by the same run.
- A default value was stored when its record was created. One that was stored empty or wrong stays so, and no command computes it again: set those records by hand.
