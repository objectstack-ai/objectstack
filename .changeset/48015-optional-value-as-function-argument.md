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

**BREAKING** for an expression that hands an optional read to a function with no default. `os validate`, `os build` and the metadata publish door refuse it. Most refusals are `cel-optional-read` and name the read and a spelling that works. A call that gets the optional another way (`optional.of(x)`, a name bound by `cel.bind`), or that stands in a `? :` with a `null` branch, is `invalid-cel` with the words "an optional value needs a default".

The fix: give the read a default, or write the plain read.

- FROM `upper(record.addr.?city)` TO `upper(record.?addr.?city.orValue(''))`
- FROM `isBlank(record.?a)` TO `isBlank(record.?a.orValue(null))`, or `isBlank(record.a)` where the record always carries the key
- FROM `coalesce(record.?a, 0)` TO `coalesce(record.?a.orValue(null), 0)`

**Stored metadata with such a call changes what it does, until you rewrite it.**

These stop or refuse something:

- A validation rule of severity `error` and a `requiredWhen` refuse each save that evaluates them. Before, `isBlank(record.?a)` never fired. `!isBlank(record.?a) && record.a > 1` answered right where `a` was filled, and now that save is refused too.
- A `readonlyWhen`, and the `visibleWhen` of an option, refuse the write that they judge.
- A hook whose `condition` is such a call refuses every operation it guards.
- A flow with such a call in a condition or in a value that a step sets is not registered at the next start, and none of its runs start. An approver expression fails its step.
- `publicSharing.eligibility` issues no link. A seed value is refused.

These change without a refusal, so look for them:

- An advisory validation rule is not applied, and the save goes on.
- An entry of an assignment rule does not match any more, with one warning in the server log. The record goes to a later entry, or has no owner.
- The `visibleWhen` of a field shows the field in the form. The `visible` of a button hides it for everybody, and its `disabled` disables it for everybody.
- A formula field, a stored computed field and a default value are empty in place of the wrong text, with a warning in the server log.

**How to find them.** An older `os validate` does not see them.

- In a project: take this release's packages, and run `os validate` before you deploy.
- Flows saved in the interface: `os migrate meta --stored` of this release names each one as a `registerFlow` TODO. It exits 0 also when it lists one, so read the list.
- Objects, rules, hooks, buttons and assignment rules saved in the interface: no command names them. For a syncable package, `os pull` brings what it carries into files, and `os validate` reads those. Look through the others for `.?` before the upgrade.
- After the upgrade, the server log of an expression that the server evaluates says `an optional value needs a default`. A `visibleWhen`, `visible` or `disabled` is evaluated in the browser and is not in that log.

Records that already hold `[OBJECT OPTIONAL]` keep it until they are computed again: after the rewrite, run `os migrate stored-expressions --changed --apply`.

A refusal of a function that refused an optional read before (`size(record.?a)`) names the same spellings now, under `cel-optional-read` in place of `invalid-cel`.
