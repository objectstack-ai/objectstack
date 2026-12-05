---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

fix(lint)!: a validation rule whose condition compares a choice field with an option label, where the record holds the option's value, is refused at validate, build and publish

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered validation-condition-option-label-refused -->

**BREAKING** accept-set narrowing. A `select`, `radio`, `multiselect` or `checkboxes` field stores the option's value (`urgent`), never its label (`Urgent`), and a validation rule's condition is evaluated against the stored record as written. So a rule comparing the field with a label never fired (`record.priority == 'Urgent'`, or `in [...]`), and its negated form refused every write, the records holding `urgent` included (`record.priority != 'Urgent'`, `!(record.priority in ['Urgent'])`). Both published with no finding.

- **Now:** `os validate`, `os build` and `os lint` report `validation-condition-option-label` as an error, and the metadata publish door refuses an `object` or `object_extension` publish carrying it with `422 INVALID_METADATA`. The finding names the field, the label written and the value to write. Judged in a rule's `condition` and in a conditional rule's `when`, its `then` / `otherwise` branches included, on the object's own rules and on the rules an object extension adds, for a field read as `record.FIELD` or `previous.FIELD`. The spellings reached: `FIELD == 'L'`, `FIELD != 'L'`, `'L' == FIELD`, `'L' != FIELD`, and each member of `FIELD in [...]` (negated or not).
- **Not refused:** the membership spelling `'L' in FIELD` on a `multiselect` or `checkboxes` field, a label that is also some option's value, a literal that is neither a label nor a value (a stored value may lie outside the options), a `readonly` field, a field bound to a shared picklist or declared by two object extensions, a label holding a quote or a backslash, a predicate in a dialect other than CEL, and a rule switched off with `active: false` (a different, active rule of the same name is still judged).
- **Stored metadata:** a stored object or extension carrying the shape still loads and its rule evaluates as before. Its next publish is refused until the condition is fixed or the rule is switched off.

| Before (refused now) | After |
|:--|:--|
| `condition: "record.priority == 'Urgent' && record.name == null"` | `condition: "record.priority == 'urgent' && record.name == null"` |
| `condition: "record.priority != 'Urgent'"` | `condition: "record.priority != 'urgent'"` |

Fix: write the option's value in place of its label, as the refusal names it; or set `active: false` on the rule.
