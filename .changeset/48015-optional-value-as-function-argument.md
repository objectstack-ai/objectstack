---
"@objectstack/formula": minor
"@objectstack/spec": minor
---

fix(formula)!: a formula function called on an optional read is refused, in place of storing `[OBJECT OPTIONAL]`

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered optional-value-as-function-argument-refused -->

`record.?city` gives the city or nothing, in a box. `upper(record.?city)` read the box and not the city, and stored the text `[OBJECT OPTIONAL]` in every record. Nothing said so. Operators and some functions (`string`, `size`, `isoDate`) refused an optional read already. Now every function does.

| Expression, `a` filled | Before | Now |
|---|---|---|
| `upper(record.?a)`, `lower`, `trim`, `joinNonEmpty([record.?a], ' ')` | **the text `[object optional]`** | refused |
| `isBlank(record.?a)` | **always false** | refused |
| `isEmpty(record.?a)` | **always true** | refused |
| `len(record.?a)`, `contains`, `startsWith`, `endsWith`, `matches`, `min`, `max`, `coalesce` | **a wrong answer** | refused |
| `round(record.?a)`, `floor`, `ceil`, `abs`, `daysBetween`, `addDays`, `addMonths`, `date`, `datetime`, `rmbUpper`, `addWorkingDays`, `addWorkingHours`, `workingDaysBetween` | no value, or a failure | refused |
| `upper(record.?a.orValue(''))` | the value | the value |

**BREAKING** for an expression that hands an optional read to a function with no default. `os validate`, `os build` and the metadata publish door refuse it as `cel-optional-read`, and name a spelling that works.

The fix: give the read a default, or write the plain read.

- FROM `upper(record.addr.?city)` TO `upper(record.?addr.?city.orValue(''))`
- FROM `isBlank(record.?a)` TO `isBlank(record.?a.orValue(null))`, or `isBlank(record.a)`
- FROM `coalesce(record.?a, 0)` TO `coalesce(record.?a.orValue(null), 0)`

**Stored metadata with such a call changes what it does before you rewrite it.** Run `os validate` on the project before the upgrade.

- A validation rule or a `requiredWhen` refuses each save that evaluates it. Before, `isBlank(record.?a)` never fired. `!isBlank(record.?a) && record.a > 1` answered right where `a` was filled, and now refuses that save too.
- A hook whose `condition` is such a call refuses every operation it guards.
- A flow with such a call in a condition or in a value that a step sets is not registered at the next start, and none of its runs start. `os migrate meta --stored` names each such flow as a `registerFlow` TODO. It exits 0 also when it lists one, so read the list.
- A formula field, a stored computed field and a default value are empty in place of the wrong text, with a warning in the server log. A seed value is refused.

Records that already hold `[OBJECT OPTIONAL]` keep it until they are computed again: after the rewrite, run `os migrate stored-expressions --changed --apply`.

A refusal of a function that refused an optional read before (`size(record.?a)`) names the same spellings now, under `cel-optional-read` in place of `invalid-cel`.
