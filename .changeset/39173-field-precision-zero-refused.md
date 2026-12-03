---
'@objectstack/spec': minor
---

fix(spec)!: a field declaring `precision: 0` is refused when it is saved or published, with a sentence that sends decimal places to `scale`

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up #39213

<!-- adr-0087: registered field-precision-zero-refused -->

**BREAKING** accept-set narrowing on the field surface (`@objectstack/spec`).

`precision` is a field's total digit count, the `p` of a DECIMAL(p, s), and every write is checked against it. So a field declaring `precision: 0` could store only the value 0: it saved and published with no complaint, and then every other value was refused ("must have at most 0 digits in total"). The author who writes it almost always means "no decimal places", which is `scale: 0`.

- **What is refused.** `precision: 0` (and any value below 1) on any field, at `os validate`, `defineStack`, the metadata save door (`422 INVALID_METADATA`, located at `fields.FIELD.precision`) and the publish of an object draft. The refusal reads: "`precision` must be a positive integer: it is the total digit count of the value … Decimal places are not declared with `precision`: on a `number`, `percent`, `rating` or `slider` field they are `scale` (a whole number declares `scale: 0`, not `precision: 0`); on a `currency` field they are the currency's own and `scale` is refused there, so delete `precision`. …"
- **FROM → TO.** `{ type: 'number', precision: 0 }` → `{ type: 'number', scale: 0 }` for a whole number (on a `currency` field, no `precision` at all); a real digit bound declares the total digits, such as `precision: 10, scale: 2` (up to 99999999.99); no limit at all omits `precision`.
- **The one-line fix.** On a `number`, `percent`, `rating` or `slider` field, replace `precision: 0` with `scale: 0`; on a `currency` field (where `scale` is refused and the currency decides the decimal places), delete `precision`.
- **Stored objects.** Nothing is rewritten: dropping the key would make every value writable, and whether the author meant `scale: 0` or a real bound is theirs to say. An object already active with `precision: 0` keeps loading and keeps refusing non-zero values until it is next saved: the engine registers it anyway with a `metadata_spec_invalid` error line naming the object, and metadata reads mark it in `_diagnostics`. That next save, and the publish of a draft stored before this release, is refused until the field is fixed. `os migrate meta` lists the `field-precision-zero-refused` entry.
- **Unchanged.** A `precision` of 1 or more parses and is enforced exactly as before.
