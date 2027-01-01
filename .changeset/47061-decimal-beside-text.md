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

**BREAKING** for an expression that computes a whole number first with a decimal and uses the result where no number fits: joined to a text, added to or compared by order with a text, a date or a length of time, as the condition of `? :`, or under `!`. `os validate`, `os build` and the metadata publish door refuse it, in the words 19.0 used. Every refused expression failed on every record. A formula field read empty, a validation rule refused every save, and a flow condition stopped the run.

The fix: write the number as text, or compare it.

- FROM `'N-' + 3 * 1.5` TO `'N-' + string(3 * 1.5)`
- FROM `1 + 2.5 ? 2 : 1` TO `1 + 2.5 > 0 ? 2 : 1`

Arithmetic with a number field is accepted as before, and so is the same shape in a branch of `? :`, in a side of `&&` or `||`, or in a macro: some record may not read it there. Nor is such a number looked up in a list, `(2 * 0.5) in [abs(6), 0.5 * record.n]`, refused by this change.

Metadata already stored with such an expression still loads and works as before. Its next save is refused until the expression changes.
