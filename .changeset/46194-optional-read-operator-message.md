---
'@objectstack/formula': patch
'@objectstack/lint': patch
---

fix(formula,lint): the error for an operator on an optional read (`record.?field > 1`) names the spellings that work

Clause-②: no
Metadata-protocol: none

A condition or formula that applies an operator to an optional read, such as `record.?amount > 1`, was refused with the engine's text alone: `no such overload: optional<dyn> > int`. The error now names your field and the ways out:

- in a condition, the plain read behind its guard: `has(record.amount) && record.amount != null && (record.amount > 1)`
- in a formula, which may return any value, the same guard as a ternary: `has(record.amount) && record.amount != null ? (record.amount * 2) : 0`
- in both, a default for the optional read: `record.?amount.orValue(0) > 1`. The default is used only where the value is missing. A stored null still reaches the operator.

A nested read is guarded from its first step (`has(record.a) && has(record.a.b) && record.a.b != null && (…)`), so it also works on a row without the parent. A read through an index, `record.?tags[0]`, is told the default alone, because `has()` takes no index. A condition that compiles to a query filter (a sharing rule) is told the plain read alone, and only where the condition then compiles. A read through a reference (`record.?account.name`) is told a null test alone in a validation rule and in a formula, and elsewhere that the site does not resolve the reference.

The null-guard finding for the same read no longer says to guard it with `!= null`, which led to a second error. It names the same two spellings. The finding for a plain read is unchanged.

One code changes. When the same condition also holds a brace in quoted text, such as `record.?status == '{x}'`, the refusal was `cel-template-brace`, with advice to remove the braces. The braces were not the fault. It is now `invalid-cel`, with the text above and with the engine's `celCode` and `pos` in place of `ref`.

Everything that was refused is still refused, and everything that was accepted is still accepted.
