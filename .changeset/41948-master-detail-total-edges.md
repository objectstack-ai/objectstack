---
'@objectstack/spec': minor
'@objectstack/lint': minor
---

fix(spec, lint)!: an empty `amountField` is refused, and the JSX `ObjectForm.subforms` entries are held to the master-detail total rule

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered master-detail-amount-field-defaulted) the existing conversion now also covers an empty amountField -->

**BREAKING** accept-set narrowing of the `record:line_items` props and of an `object-master-detail-form` detail entry (`details[]`): `amountField` must name a column, so an empty string is refused at parse on both, and the published JSON Schema carries the same rule (`minLength`). The renderers read `amountField` only when it names a column, so an entry with `amountField: ''` beside `totalField` passed the presence rule and then saved no parent total, and one with `amountField: ''` alone drew no running total.

- **Conversion.** The ADR-0087 conversion `master-detail-amount-field-defaulted` now treats an empty `amountField` beside `totalField` as a missing one (it writes the column the renderer summed, where it can prove it) and deletes an empty `amountField` on an entry that saves no parent total, which is lossless. It also no longer proves a detail entry's column from the child object as authored when an object extension of the child in the same stack adds or replaces the relationship field, or adds a field referencing the parent where the relationship is derived: such an entry is left as stored and reported as a TODO, because the extension can change the column the renderer summed.
- **React pages.** `@objectstack/lint`'s react-page props check now refuses a static `<ObjectForm subforms>` entry that sets `totalField` with no (or an empty) `amountField` (`react-prop-missing-required`, at the entry's `totalField`). That prop reaches the master-detail renderer with no parse, so such an entry saved a parent total of 0.

Fix: set `amountField` to the numeric child column to sum, or delete it (and `totalField`, which needs it) to draw no total. `os migrate meta --from 18` lists the entry `master-detail-amount-field-defaulted`.
