---
'@objectstack/formula': minor
---

fix(formula): the remainder of two number fields answers, as in `record.quantity % record.pack_size`

Clause-②: yes (widening)
Metadata-protocol: added

A formula that takes the remainder of two number fields, or of a number field and a decimal such as `3.0`, passed `os validate` and failed on every record. A `formula` field read empty, and a save wrote empty into a stored computed field. With quantity 7 and pack size 3:

| Formula | Before | Now |
|:---|:---|:---|
| `record.quantity % record.pack_size` | no value | 1 |
| `record.quantity % 3.0` | no value | 1 |
| `record.quantity % record.pack_size == 1` | no value | true |
| `record.quantity % 3` | 1 | 1 |

The sign follows the left side: -7 and 3 give -1.

**A remainder by zero is not a number, as in `record.quantity % 0` before.** A `formula` field shows no number. A stored computed field **refuses the save** with "must be a number", as `record.quantity / record.pack_size` does; before, the save passed and stored empty. Where the right side can be 0, write `record.pack_size == 0 ? null : record.quantity % record.pack_size`.

`os validate` and the save and publish doors also accept a remainder of two decimals written out, such as `7.5 % 2.0` or `double(record.quantity) % double(record.pack_size)`, which they refused.

**A condition can answer rightly on a record where it fell back to its old answer.** `100 - record.discount == 93 ? record.quantity % record.pack_size : 0` answered 0 for a discount of 7, and answers the remainder now. So does a comparison of such a remainder where a number arrives as text: with discount `'4.00'` and pack size 3, `(10 - record.discount) % record.pack_size == 0` answered false, and answers true now.

**A condition with such a remainder decides now.** `record.quantity % record.pack_size != 0` failed on every record. So a validation rule, a flow, the `visibleWhen`, `requiredWhen` or `readonlyWhen` of a field, or `publicSharing.eligibility` can decide otherwise than before. Read each of these conditions that uses a remainder.

**What to do after the upgrade**

- A `formula` field is computed on each read: it is right at once.
- A stored computed field that was saved empty stays empty until its record is saved. Run `os migrate stored-expressions --changed` to list the values that differ; it writes nothing. Run `os migrate stored-expressions --changed --apply` to fill them; add `--yes` outside a terminal.
- A default value that was stored empty stays empty, and no command computes it again: set those records by hand.
