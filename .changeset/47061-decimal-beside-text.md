---
"@objectstack/formula": minor
"@objectstack/spec": minor
---

fix(formula)!: a whole number times a decimal, joined to a text, is refused at the save again

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered cel-decimal-beside-text-refused -->

`'N-' + 3 * 1.5` fails on every record: a text and a number do not join. 19.0 refused it at the save. 19.1.0 began to read the result of a whole number written first with a decimal by its value, so that `(1 + 1.5) * 2 == 5` answers, and accepted this one with it.

| Expression | 19.0 | 19.1.0 | Now |
|---|---|---|---|
| `'N-' + 1.5 * 3` | refused | refused | refused |
| `'N-' + 3 * 1.5` | refused | **accepted, always fails** | refused |
| `1 + 2.5 ? 2 : 1` | refused | **accepted, always fails** | refused |
| `(1 + 1.5) * 2 == 5` | refused | true | true |

**BREAKING** for an expression that computes a whole number first with a decimal and uses the result where no number fits: joined to a text, in arithmetic with or compared by order with a text, a yes/no, a date, a length of time or a list, as the condition of `? :`, or under `!`. `os validate`, `os build` and the metadata publish door refuse it, as 19.0 did. Every refused expression failed on every record. A formula field read empty, a validation rule refused every save, and a flow condition stopped the run.

The fix: write the number as text, or compare it.

- FROM `'N-' + 3 * 1.5` TO `'N-' + string(3 * 1.5)`
- FROM `1 + 2.5 ? 2 : 1` TO `1 + 2.5 > 0 ? 2 : 1`

An expression with no whole number first with a decimal, `'N-' + record.n * 1.5`, is judged as before. A list of such numbers joined to another list, `[3 * 1.5] + [2]`, answers and is accepted. So is the same shape in a branch of `? :`, in a side of `&&` or `||`, or in a macro: some record may not read it there. Nor is such a number looked up in a list, `(2 * 0.5) in [abs(6), 0.5 * record.n]`, refused by this change.

**A stored flow with such an expression stops running.** At the next start the flow is not registered, where the expression is a condition or a value that a step sets. Until now only a run that reached that step failed. A run that took another way ended well, and now it does not start either. Before the upgrade, or right after it, run `os migrate meta --stored`: it names each such flow and the place in it, as a `registerFlow` TODO. It exits 0 also when it lists one, so read the list. The server log of the start names the flow too: `[Automation] failed to register flow`.

Other stored metadata:

- A hook whose `condition` is such an expression refused every operation it guards, and still does. The answer is now a 500 in place of a 400, and the start logs the hook by name: `condition formula failed to compile`.
- A formula field, a stored computed field, a default value, a validation rule, a `requiredWhen` and an action load and answer as before.
- A sharing rule and a row rule could not hold such an expression: a query filter has no arithmetic.

The next save of any of these is refused until the expression changes.
