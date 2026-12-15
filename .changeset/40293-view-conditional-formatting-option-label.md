---
'@objectstack/lint': minor
'@objectstack/spec': minor
---

feat(lint)!: a list view's `conditionalFormatting[].condition` that compares a choice field with an option label, where the record holds the option's value, is refused at validate, build and the view and page publish doors

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered view-conditional-formatting-option-label-refused -->

**BREAKING** accept-set narrowing. A `select`, `radio`, `multiselect` or `checkboxes` field stores the option's value (`confirmed`), never its label (`Confirmed`), and the grid, the list and the board evaluate a list view's row formatting rules against each stored row, the first rule that holds styling the row or card. So a rule comparing the field with a label never styled a row; written with `!=` or a negated `in`, it styled every row and no rule after it was ever reached. Both published with no finding.

- **Now:** `os validate`, `os build` and `os lint` report `conditional-formatting-option-label` as an error, and the metadata publish door refuses a `view` or `page` publish carrying it with `422 INVALID_METADATA`. Judged in each `conditionalFormatting[].condition` of a view's list views (`list`, each `listViews` entry, a flattened list view), bound by the list view's `data.object`, then the view's `objectName` or `object`; and of each `object-grid`, `object-kanban` or `list-view` page block, bound by the block's `dataSource.object`, then its `objectName` (a `list-view` block: its `data.object`). The condition is read as `record.FIELD` against the options of the bound object. The finding names the field, the label written and the value to write. New export: `CONDITIONAL_FORMATTING_OPTION_LABEL` from `@objectstack/lint`.
- **Not refused:** a list view or block handed rows of its own, which are not the object's stored records and may hold the label itself (`data.provider: 'value'`, an `object-grid`'s `staticData`, an `object-kanban`'s `data` cards), a list view on any other provider that is not `object` (such as `schema`), which is simply not judged, an object's own `listViews`, a field's own `conditionalFormatting`, a block bound to no object of its own, a report (`conditionalFormatting` is not a report key), the membership spelling `'L' in FIELD`, a label that is also some option's value, a literal that is neither a label nor a value, a `readonly` field, a field bound to a shared picklist or declared by two object extensions, a label holding a quote or a backslash, and a predicate in a dialect other than CEL.
- **Stored metadata:** a stored view or page carrying the shape still loads and its rule evaluates as before. Its next publish is refused, even for an unrelated edit, until the condition compares the option value or the rule is dropped.

| Before (refused now) | After |
|:--|:--|
| `conditionalFormatting: [{ condition: "record.status == 'Confirmed'", style: { color: '#16a34a' } }]` | `conditionalFormatting: [{ condition: "record.status == 'confirmed'", style: { color: '#16a34a' } }]` |
| `conditionalFormatting: [{ condition: "record.priority in ['Urgent']", style: { fontWeight: 'bold' } }]` | `conditionalFormatting: [{ condition: "record.priority in ['urgent']", style: { fontWeight: 'bold' } }]` |

Fix: rewrite the label literal to the option's value, as the refusal names it.
