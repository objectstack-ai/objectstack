---
'@objectstack/formula': patch
'@objectstack/lint': patch
---

fix(formula,lint): the error for an operator on an optional read (`record.?field > 1`) names the two spellings that work

Clause-②: no
Metadata-protocol: none

A condition or formula that applies an operator to an optional read, such as `record.?amount > 1`, was refused with the engine's text alone: `no such overload: optional<dyn> > int`. The error now names your field and both ways out:

- the plain read behind its guard: `has(record.amount) && record.amount != null && record.amount > 1`
- a default for the optional read: `record.?amount.orValue(0) > 1`. The default is used only where the field is missing. A field that is present and empty holds null, so it still needs the guard.

A condition that compiles to a query filter (a sharing rule) is told the plain read alone, because a filter takes neither `has()` nor `.orValue()`.

The null-guard finding for the same read no longer says to guard it with `!= null`, which led to a second error. It names the same two spellings. The finding for a plain read is unchanged.

Only the words change. Everything that was refused is still refused, and everything that was accepted is still accepted.
