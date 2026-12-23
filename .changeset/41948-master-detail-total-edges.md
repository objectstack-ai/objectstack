---
'@objectstack/spec': minor
'@objectstack/lint': minor
---

fix(spec, lint)!: an empty `amountField` is refused, and the JSX `ObjectForm.subforms` entries are held to the master-detail total rule

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered master-detail-amount-field-defaulted) the existing conversion now also covers an empty amountField -->

**BREAKING** accept-set narrowing of the `record:line_items` props and of an `object-master-detail-form` detail entry (`details[]`): `amountField` must name a column, so an empty string is refused at parse on both, and the published JSON Schema carries the same rule (`minLength`). The renderers read `amountField` only when it names a column, so an entry with `amountField: ''` beside `totalField` passed the presence rule and then saved no parent total, and one with `amountField: ''` alone drew no running total.

- **Conversion.** The ADR-0087 conversion `master-detail-amount-field-defaulted` now also rewrites an empty `amountField`. Beside `totalField` it writes the column the renderer summed: on `record:line_items` as for a missing one, and on a detail entry `amount`, since the master-detail renderer kept the empty string and so never read the child's declared `inlineAmountField`. On an entry that saves no parent total it is deleted where that is lossless: always on `record:line_items`, and on a detail entry only where the entry is kept as authored or the stack proves the child's relationship field declares no `inlineAmountField`. Otherwise deleting it could start a running total that was never drawn, so the entry is left as stored and reported as a TODO. It also no longer proves a detail entry's column from the child object as authored when an object extension of the child in the same stack adds or replaces the relationship field, or adds a field referencing the parent where the relationship is derived: such an entry is left as stored and reported as a TODO, because the extension can change the column the renderer summed.
- **React pages.** `@objectstack/lint`'s react-page props check now refuses a static `<ObjectForm subforms>` entry that sets `totalField` with no (or an empty) `amountField` (`react-prop-missing-required`, at the entry's `totalField`); an empty `totalField` saves no parent total and is not judged. That prop reaches the master-detail renderer with no parse, so such an entry saved a parent total of 0.

Fix: set `amountField` to the numeric child column to sum, or delete it (and `totalField`, which needs it) to draw no total. `os migrate meta --from 19.0` lists the entry `master-detail-amount-field-defaulted`.
