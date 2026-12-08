---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

**Shipped in 19.0.0-next.5**, whose CHANGELOG missed this entry; listed here one prerelease late.

fix(lint)!: a field rule (`requiredWhen`, `readonlyWhen`, `visibleWhen`, an option's `visibleWhen`) that compares a choice field with an option label, where the record holds the option's value, is refused at validate, build and publish

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered field-rule-option-label-refused -->

**BREAKING** accept-set narrowing. A `select`, `radio`, `multiselect` or `checkboxes` field stores the option's value (`urgent`), never its label (`Urgent`), and a field's rules are evaluated against the stored record. So a field rule comparing the field with a label never applied: a `requiredWhen` of `record.priority == 'Urgent'` never required the field, a `readonlyWhen` never locked it, a `visibleWhen` never showed it (nor, on a required field, required it), and an option's `visibleWhen` never offered the option, so a write picking it was refused. Written with `!=` or a negated `in`, each held on every record. All published with no finding.

- **Now:** `os validate`, `os build` and `os lint` report `field-rule-option-label` as an error, and the metadata publish door refuses an `object` or `object_extension` publish carrying it with `422 INVALID_METADATA`. The finding names the field, the label written and the value to write. Judged in a field's `requiredWhen`, `readonlyWhen` and `visibleWhen` and in each option's `visibleWhen`, on the object's own fields and on the fields an object extension adds, for a field read as `record.FIELD` or `previous.FIELD`. The spellings reached: `FIELD == 'L'`, `FIELD != 'L'`, `'L' == FIELD`, `'L' != FIELD`, and each member of `FIELD in [...]` (negated or not). New export: `FIELD_RULE_OPTION_LABEL` from `@objectstack/lint`.
- **Not refused:** a `parent.FIELD` read (the master record's field), the membership spelling `'L' in FIELD` on a `multiselect` or `checkboxes` field, a label that is also some option's value, a literal that is neither a label nor a value, a `readonly` field, a field bound to a shared picklist or declared by two object extensions, a label holding a quote or a backslash, and a predicate in a dialect other than CEL.
- **Stored metadata:** a stored object or extension carrying the shape still loads and its rule evaluates as before. Its next publish is refused until the predicate compares the option value or is dropped.

| Before (refused now) | After |
|:--|:--|
| `requiredWhen: "record.priority == 'Urgent'"` | `requiredWhen: "record.priority == 'urgent'"` |
| `readonlyWhen: "record.priority != 'Urgent'"` | `readonlyWhen: "record.priority != 'urgent'"` |
| `options: [{ value: 'phone', label: 'Phone', visibleWhen: "record.priority == 'Low'" }]` | `options: [{ value: 'phone', label: 'Phone', visibleWhen: "record.priority == 'low'" }]` |

Fix: rewrite the label literal to the option's value, as the refusal names it.
