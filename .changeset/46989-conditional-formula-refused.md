---
'@objectstack/formula': minor
'@objectstack/spec': patch
---

fix(formula)!: a conditional formula that has no answer as written, or is nested too deep to stand beside `null`, is refused at build, at publish and at run time

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered conditional-formula-without-answer-refused -->

**BREAKING** accept-set narrowing. No switch restores the old behaviour.

The engine rewrites some formulas before it reads them: `condition ? value : null`, `has()` over an indexed value and, when it runs them, a date field compared with `today()` or another date. Two kinds of rewritten formula were accepted only because the engine lost some of their brackets. Each answered the value of another formula, with one warning in the log. Both are refused now, and the warning is gone.

| Refused now | What the author sees | Write instead |
|:---|:---|:---|
| **No answer as written**: `record.ok ? -(record.a > record.b) : null`, `record.ok ? now() - (duration("1h") - now()) : null` | `invalid-cel` with the words the formula gets without its condition: `no such overload: -bool` | what was meant: `record.ok ? !(record.a > record.b) : null`, or a number for each answer, `record.ok ? (record.a > record.b ? -1 : 0) : null`; `record.ok ? now() - duration("1h") : null` |
| **Nested too deep beside `null`**: about 29 levels of `record.t - (record.t - (…))` under a condition | `cel-too-large`: `Exceeded maxDepth (32): the formula is nested too deep to stand beside null in a condition` | a shorter formula, or a part of it in a formula field of its own: `record.ok ? record.t - record.part : null` |

**A formula of the second kind can be right as written.** It answers alone, and beside a value that is not `null`. The engine puts a wrapper of its own around a value beside `null`, and that takes the last level of the limit of 32. In the measured shapes one level is taken away: 28 levels under a condition still answer.

**A stored formula of either kind, after the upgrade:**

- A `formula` field reads `null` in a list, on the record page and in the answer to a save. The log names the object, the field and the reason. The other fields of the record are not touched.
- A stored computed field (a field of another type with an `expression`) keeps its old value until its record is saved. That save stores `null`.
- A validation rule refuses every insert and update of its object, with the reason, until it is corrected.
- **A flow with such a condition is not registered at start, so it does not run.** The log names the flow and the condition.

**What to do before the upgrade**

- Run `os validate` with this release, and rewrite each formula it names as in the table above. Saving or publishing the item refuses it with the same finding.
- After the rewrite, run `os migrate stored-expressions --changed` to list the stored values that differ, and add `--apply` to correct them.
