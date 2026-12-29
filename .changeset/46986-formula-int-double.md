---
'@objectstack/formula': minor
---

fix(formula): a whole number beside a number field can be computed with and compared again, as in `(100 - record.discount) * 2`

Clause-②: yes (widening)
Metadata-protocol: semantic

A formula in which a whole number stands before a number field, and the result then meets another whole number, passed `os validate` and failed on every record. A `formula` field read empty, and a save wrote empty into a stored computed field. The engine took `100 - record.discount` for a whole number although its value is a decimal. It reads the value now.

With discount 7:

| Formula | Before | Now |
|:---|:---|:---|
| `(100 - record.discount) * 2` | no value | 186 |
| `2 * record.discount * 3` | no value | 42 |
| `1 + record.discount + 2` | no value | 10 |
| `(100 - record.discount) / 100 * record.price` | no value | the discounted price |
| `100 - record.discount == 93` | false | true |
| `100 - record.discount != 93` | true | false |

**A comparison that was wrongly false can be true now.** `==` and `!=` answer rightly wherever one side is a whole number combined with a number field. So a validation rule may start to refuse a save, a flow may start, and a field may be shown, hidden or required where it was not. Two such conditions govern access: the `readonlyWhen` of a field, which may lock or unlock it, and the `publicSharing.eligibility` that says which records may be shared by a public link. Read each of these conditions that compares such a result with `==` or `!=`.

**Other answers that change**: `int(1 + record.rate)` drops the decimals (it answered 3.5 for a rate of 2.5, now 3), `type(1 + record.rate)` says `double`, and the text of a division by zero is `+Inf` where it was `Infinity`.

**More formulas pass.** `os validate` and the save and publish doors accept `1 + record.rate == 3.5` and `record.a > 1 ? 1 + record.rate : 0.5`, which they refused. A formula that begins with a decimal step and then needs a whole number is refused at publish, as before: `daysFromNow(1.5 - 1)`, `(1.5 + 1) * 2 == 5`.

**No formula loses its answer.** A few shapes answer only because the result counts as a whole number: `daysFromNow(1 + record.x)`, `[1 + record.x, 2]`, `'text'.substring(1 + record.x)`, `(10 - record.x) % record.a`. The engine reads such a formula a second time, the old way, on the records where the first reading fails. That takes about 11 microseconds for each record, where it took less than 1. Two whole numbers are divided as before (`7 / 2` is 3), and `daysFromNow(record.x)` still needs `int(…)`. When both readings fail, the error is that of the first one, so its words can differ from before.

One limit: where a comparison is true now and the part behind it fails on a record, that record keeps the answer it had. `100 - record.discount == 93 ? record.bonus + 1 : 0` answers 0 while `bonus` is empty.

**What to do after the upgrade**

- A `formula` field is computed on each read: it is right at once.
- A stored computed field (a field of another type with an `expression`) keeps its empty or wrong value until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Run `os migrate stored-expressions --changed --apply` to correct them; it asks first, so add `--yes` where there is no terminal. The roll-ups over them are corrected by the same run.
- A default value was stored when its record was created. One that was stored empty stays empty, and no command computes it again: set those records by hand.
