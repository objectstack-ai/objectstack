---
"@objectstack/lint": minor
"@objectstack/spec": patch
---

fix(lint)!: a page, form or app is refused when a display condition in it hands a function an optional read with no default

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill says such a condition is accepted)

<!-- adr-0087: not-required (already-registered optional-value-as-function-argument-refused) that entry covers the same call at every site that takes CEL, with the same rewrite; this change makes the check name it at four more sites -->

**BREAKING** accept-set narrowing when a page, form or app is saved or published, and in `os validate` / `os build` / `os lint`.

- **Before.** The engine refuses `isBlank(record.?a)`: an optional read is a box, and a function takes the value in it. `os validate` said so for a button or a field rule, and said nothing in the four places below. The console then hid the page component or the navigation entry, or showed the form section or field.
- **Refused now**, as `visibility-predicate-type-fault` (the save answers `422 INVALID_METADATA`): `isBlank(record.?a)`, `upper(record.?a) == "X"`, `isBlank(optional.of(1))` and every other function call like them, in
  - the `visibleWhen` of a page component,
  - the `visibleWhen` of a form section and of a form field, on a form bound to an object,
  - the `visible` of an app navigation entry.
- **Refused too, although it answers for some records:** `has(record.a) || isBlank(record.?a)`. The call fails on each record without `a`. The finding does not say that such a condition never evaluates.
- **Not changed.** A condition that fails only for some data (`record.a > 1` on a null) is accepted. Stored metadata keeps loading; only its next save is judged.

**What an author does.** Give the read a default, or write the plain read:

- FROM `isBlank(record.?a)` TO `isBlank(record.?a.orValue(null))`, or `isBlank(record.a)` where the record always carries the key
- FROM `upper(record.?a) == "X"` TO `upper(record.?a.orValue('')) == "X"`

The upgrade notes of `optional-value-as-function-argument-refused` no longer list these four places among those that `os validate` does not judge.
