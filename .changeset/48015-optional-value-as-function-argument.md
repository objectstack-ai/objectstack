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

**BREAKING** for an expression that hands an optional read to a function with no default. `os validate`, `os build` and the metadata publish door refuse it, in the places that they judge (see below). Most refusals are `cel-optional-read` and name the read and a spelling that works. A call that gets the optional another way (`optional.of(x)`, a name bound by `cel.bind`), or that stands in a `? :` with a `null` branch, is `invalid-cel` with the words "an optional value needs a default".

The fix: give the read a default, or write the plain read.

- FROM `upper(record.addr.?city)` TO `upper(record.?addr.?city.orValue(''))`
- FROM `isBlank(record.?a)` TO `isBlank(record.?a.orValue(null))`, or `isBlank(record.a)` where the record always carries the key
- FROM `coalesce(record.?a, 0)` TO `coalesce(record.?a.orValue(null), 0)`

**Stored metadata with such a call changes what it does, until you rewrite it.** After the upgrade:

| Where the call stands | What happens |
|---|---|
| A validation rule of severity `error`, `requiredWhen` | each save that evaluates it is refused, also of a record with the field filled |
| `readonlyWhen`, the `visibleWhen` of an option | the write that it judges is refused |
| The `condition` of a hook | every operation it guards is refused |
| A condition of a flow, or a value a step sets | the flow is not registered at the next start, and none of its runs start |
| An approver expression | the step fails |
| `publicSharing.eligibility` | no link is issued, and a link issued before does not open |
| A seed value | the seed is refused |
| An advisory validation rule | it is not applied, and the save goes on |
| An entry of an assignment rule | it does not match, with one warning in the server log; the record goes to a later entry or has no owner |
| The `visibleWhen` of a field or a section in a form | it is shown; a field that is also `required` must be filled, and the server refuses a create that leaves it empty and an update that clears it |
| The `visibleWhen` of a field group, a page block or a tab, the `visible` of a navigation entry | it is hidden for everybody |
| The `trigger.condition` of an agent | the agent does not run, with an error in the server log |
| The `visible` of a button | the button is hidden for everybody |
| The `disabled` of a button | the button is disabled for everybody |
| A formula field, a stored computed field, a default value | it is empty, with a warning in the server log |

Apart from that `required` field, the last eight give no refusal, so look for them. Other display conditions fail as their key fails on any fault.

**How to find them.** An older `os validate` does not see them.

- In a project: take this release's packages, and run `os validate` before you deploy.
- A clean `os validate` is not the whole answer: it does not judge this everywhere. Search the whole project too, for each of `.?`, `[?` and `optional.` as plain text (`grep -rnF -e '.?' -e '[?' -e 'optional.'`), and give each read that goes to a function its default. Not judged, among others: the criteria of an assignment rule, an expression as a default value or a seed value, `publicSharing.eligibility`, the conditions of the built-in Edit and Delete and of a bulk action, the `visibleWhen` of a page block, a tab, or a section or field of a form view, the `visible` of a navigation entry.
- Flows saved in the interface: `os migrate meta --stored` of this release names each one as a `registerFlow` TODO. It exits 0 also when it lists one, so read the list.
- Objects, rules, hooks, buttons, assignment rules, pages, navigation, views and agents saved in the interface: no command names them. For a syncable package, `os pull` brings what it carries into files, and you check those as in a project. Look through the others for the same three texts before the upgrade.
- After the upgrade, the server log of an expression that the server evaluates says `an optional value needs a default`. What only the browser evaluates is not in that log: among others page blocks, tabs, navigation, buttons, form sections, field groups, and the `visibleWhen` of a field that is not `required`.

Records that already hold `[OBJECT OPTIONAL]` keep it until they are computed again: after the rewrite, run `os migrate stored-expressions --changed --apply`.

A refusal of a function that refused an optional read before (`size(record.?a)`) names the same spellings now, under `cel-optional-read` in place of `invalid-cel`.
