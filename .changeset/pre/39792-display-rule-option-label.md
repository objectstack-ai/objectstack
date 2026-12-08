---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: a display rule (`uiReadonlyWhen`, `settledWhen`, a field group's `visibleWhen`, a line-grid column's `readonlyWhen` / `requiredWhen`) or a field rule's `parent.FIELD` that compares a choice field with an option label, where the record holds the option's value, is refused at validate, build and publish

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered display-rule-option-label-refused -->

**BREAKING** accept-set narrowing. A `select`, `radio`, `multiselect` or `checkboxes` field stores the option's value (`confirmed`), never its label (`Confirmed`), and the console evaluates these rules against the stored record. So a rule comparing the field with a label never applied: an object's or a field's `uiReadonlyWhen` never locked anything by hand, a `settledWhen` never settled the deadline (its overdue colour never cleared), a field group's `visibleWhen` never showed the group, and a `master_detail` field's `inlineColumns[]` `readonlyWhen` / `requiredWhen` never made the cell read-only or required. Written with `!=` or a negated `in`, each held on every record (with an object's `uiReadonlyWhen`, every field that has no `uiReadonly` or `uiReadonlyWhen` of its own locked on every record). A field's `requiredWhen`, `readonlyWhen` or `visibleWhen` reading the master-detail header as `parent.FIELD` had the same flaw, on the server too. All published with no finding.

- **Now:** `os validate`, `os build` and `os lint` report `display-rule-option-label` as an error, and the metadata publish door refuses an `object` or `object_extension` publish carrying it with `422 INVALID_METADATA`. Judged in an object's and a field's `uiReadonlyWhen` (read as `record.FIELD` or `previous.FIELD`), a field's `settledWhen`, each `fieldGroups[].visibleWhen` on an object or an object extension, and each `inlineColumns[]` `readonlyWhen` / `requiredWhen` of a `master_detail` field: `record.FIELD` against the object's own options, and in a column `parent.FIELD` against the options of the header object the field references. A field rule's `parent.FIELD` (`requiredWhen`, `readonlyWhen`, `visibleWhen`, an option's `visibleWhen`), on an object with exactly one `master_detail` field, is now refused as `field-rule-option-label` against the header's options. The finding names the field, the label written and the value to write. New export: `DISPLAY_RULE_OPTION_LABEL` from `@objectstack/lint`.
- **Not refused:** a list view's `conditionalFormatting`, a field's own `conditionalFormatting`, a `parent.FIELD` on an object with no or two `master_detail` fields, the membership spelling `'L' in FIELD`, a label that is also some option's value, a literal that is neither a label nor a value, a `readonly` field, a field bound to a shared picklist or declared by two object extensions, a label holding a quote or a backslash, and a predicate in a dialect other than CEL.
- **Stored metadata:** a stored object or extension carrying the shape still loads and its rule evaluates as before. Its next publish is refused, even for an unrelated edit, until the predicate compares the option value or is dropped.

| Before (refused now) | After |
|:--|:--|
| `uiReadonlyWhen: "record.status == 'Confirmed'"` | `uiReadonlyWhen: "record.status == 'confirmed'"` |
| `settledWhen: "record.status in ['Done']"` | `settledWhen: "record.status in ['done']"` |
| `fieldGroups: [{ key: 'shipping', visibleWhen: "record.kind != 'Pickup'" }]` | `fieldGroups: [{ key: 'shipping', visibleWhen: "record.kind != 'pickup'" }]` |
| `inlineColumns: [{ name: 'qty', readonlyWhen: "parent.status == 'Paid'" }]` | `inlineColumns: [{ name: 'qty', readonlyWhen: "parent.status == 'paid'" }]` |
| `readonlyWhen: "parent.status == 'Paid'"` (a field on a detail object) | `readonlyWhen: "parent.status == 'paid'"` |

Fix: rewrite the label literal to the option's value, as the refusal names it.
