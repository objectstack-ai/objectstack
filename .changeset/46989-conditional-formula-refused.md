---
'@objectstack/formula': minor
'@objectstack/spec': patch
---

fix(formula)!: a conditional formula that has no answer as written is refused at build, at publish and at run time, and a deeply nested one answers its own value

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered conditional-formula-without-answer-refused -->

**BREAKING** accept-set narrowing. No switch restores the old behaviour.

The engine rewrites some formulas before it reads them: `condition ? value : null`, `has()` over an indexed value and, when it runs them, a date field compared with `today()` or another date. Two kinds of rewritten formula lost some of their brackets on the way. Each answered the value of another formula, with one warning in the log. The brackets stay now, and the warning is gone.

**Refused now: a formula with no answer as written**

| Formula | What the author sees | Write instead |
|:---|:---|:---|
| `record.ok ? -(record.a > record.b) : null` | `invalid-cel` with the words the formula gets without its condition: `no such overload: -bool` | what was meant: `record.ok ? !(record.a > record.b) : null`, or a number for each answer, `record.ok ? (record.a > record.b ? -1 : 0) : null` |
| `record.ok ? now() - (duration("1h") - now()) : null` | the same finding, about the length of time and the moment | `record.ok ? now() - duration("1h") : null` |

After the upgrade, a stored formula of this kind does this:

- A `formula` field reads `null` in a list, on the record page and in the answer to a save. The log names the object, the field and the reason. The other fields of the record are not touched.
- A stored computed field (a field of another type with an `expression`) keeps its old value until its record is saved. That save stores `null`.
- A validation rule refuses every insert and update of its object, with the reason, until it is corrected.
- **A flow with such a condition is not registered at start, so it does not run.** The log names the flow and the condition.

What to do before the upgrade: run `os validate` with this release, and rewrite each formula it names as in the table above. Saving or publishing the item refuses it with the same finding.

**Put right: a formula nested to the last level of the depth limit**

The limit of 32 levels is for the text an author writes. The engine's own wrappers no longer count against it, so these formulas answer as written:

- About 29 levels of `record.t - (record.t - (…))` under a condition with `null` on one side. It answered another formula's value (-2751 for a formula that is 51), or was refused although its author passed no limit.
- A comparison of a date field with `today()` or another date, and a number stored as text, at that depth. They passed the publish check and failed on every record.

A formula that its author nests past 32 levels is refused as before, with the same message. The other limits are unchanged.

A stored computed field that was filled with such a wrong value keeps it until its record is saved: `os migrate stored-expressions --changed` lists the values that differ, and `--apply` corrects them.
