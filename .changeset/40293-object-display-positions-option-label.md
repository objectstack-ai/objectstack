---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: `display-rule-option-label` now also refuses a select-label comparand at the object-definition positions it did not read: a field's `uiReadonlyWhen` read as `parent.FIELD`, a line-grid column's own declared options, a `'primary'` lookup's `inlineColumns`, and the `userActions` row CRUD override predicates

Clause-②: yes (narrowing) — `display-rule-option-label` widens to the object-door positions ruled in step 1: `parent.F` in a field's `uiReadonlyWhen` (and `settledWhen` only if `parent` is bound there; it is not today, measurement 7626403449), an `inlineColumns` entry's own declared `options`, lookup `inlineColumns[].readonlyWhen` / `requiredWhen` (both roots), and `userActions` row CRUD override `visibleWhen` / `disabledWhen`; `objectExtensions.fieldPatches` already refuses these keys at parse
Metadata-protocol: narrowed

<!-- adr-0087: registered object-display-positions-option-label-refused -->

**BREAKING** accept-set narrowing. A `select`, `radio`, `multiselect` or `checkboxes` field stores the option's value (`closed`), never its label (`Closed`), and the console evaluates these predicates against the stored row, so a label comparand never matched: the line grid never locked the cell by hand, the column was never read-only or required, the Edit, Delete or Change Owner button was never shown (or never disabled). Written with `!=` or a negated `in`, each held on every record. All published with no finding.

- **Now:** `os validate`, `os build` and `os lint` report `display-rule-option-label` as an error at these positions, and the metadata publish door refuses an `object` or `object_extension` publish carrying one with `422 INVALID_METADATA`:
  - a field's `uiReadonlyWhen` read as `parent.FIELD`, which the line grid evaluates with the header record bound; judged against the options of the one header object every grid-drawing relationship of the line references (a `master_detail` field with no `relatedList` or `relatedList: 'primary'`, a lookup with `relatedList: 'primary'`);
  - a line-grid column's `readonlyWhen` / `requiredWhen` read as `record.NAME`, where the column `NAME` declares `type: 'select'` or `'multiselect'` with its own `options`: judged against the column's options, which the cell offers in place of the child field's;
  - a lookup field's `inlineColumns[].readonlyWhen` / `requiredWhen` when the lookup has `relatedList: 'primary'`, read as `record.FIELD` (this object's options) or `parent.FIELD` (the referenced object's options);
  - the `visibleWhen` / `disabledWhen` of an object's `userActions.edit`, `userActions.delete` and `userActions.transfer` overrides, read as `record.FIELD`.
  The finding names the field, the label written and the value to write.
- **Not refused:** a `userActions.create` or `userActions.import` override (it reads the host record of a related list, a row of another object), a lookup's `inlineColumns` when the lookup draws no grid, a `parent.FIELD` where the line's grids reference two different headers, a `parent.FIELD` in a `settledWhen` (nothing binds `parent` there), an untyped or `boolean` column's options, the membership spelling `'L' in FIELD`, a label that is also some option's value, a literal that is neither a label nor a value, a `readonly` field, a field bound to a shared picklist or declared by two object extensions, a label holding a quote or a backslash, and a predicate in a dialect other than CEL.
- **Stored metadata:** a stored object or extension carrying the shape still loads and its predicate evaluates as before. Its next publish is refused, even for an unrelated edit, until the predicate compares the option value or is dropped.

| Before (refused now) | After |
|:--|:--|
| `userActions: { delete: { visibleWhen: "record.status != 'Closed'" } }` | `userActions: { delete: { visibleWhen: "record.status != 'closed'" } }` |
| `uiReadonlyWhen: "parent.status == 'Confirmed'"` on a line field | `uiReadonlyWhen: "parent.status == 'confirmed'"` |
| `inlineColumns: [{ name: 'size', type: 'select', options: [{ label: 'Large', value: 'lg' }] }, { name: 'note', readonlyWhen: "record.size == 'Large'" }]` | `… readonlyWhen: "record.size == 'lg'"` |

Fix: rewrite the label literal to the option's value, as the refusal names it.
