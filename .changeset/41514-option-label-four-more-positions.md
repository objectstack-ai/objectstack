---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: an option's label compared in an object's own list formatting, a line's hand lock, a page grid bound by `data.object` or an `object-form` section is refused

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: #41514 (the list of refused and accepted positions in `objectstack-data` `rules/validation.md`, in its own pull request)

<!-- adr-0087: registered option-label-four-more-positions-refused -->

**BREAKING** accept-set narrowing at the object and page save (Studio, REST `PUT /api/v1/meta/TYPE/NAME`, MCP) and in `os validate` / `os build` / `os lint`.

A choice field stores the option's value, so a condition that compares it with the option's label never matches. Most conditions already refused the label; these accepted it in silence.

- **Refused now as `conditional-formatting-option-label`:** `conditionalFormatting[].condition` of a list view in an object's own `listViews`, and of an `object-grid` page block that names its object in `data.object`.
- **Refused now as `display-rule-option-label`:** an object's own `uiReadonlyWhen` read as `parent.FIELD`, where a parent's field group places its lines; and in an `object-form` page block's `sections`, a section's `visibleWhen`, a `{ field }` entry's `visibleWhen`, and an inline field's `visibleWhen`, `readonlyWhen` and `requiredWhen`.
- **No longer refused:** an `object-grid` with a `data.object` and a different `objectName` (or `dataSource.object`) was checked against the other object's options. It is now checked against `data.object`, the object it lists.
- **Not changed:** a stored object or page keeps loading and working as before. Its next publish is refused, an unrelated edit included, until the condition is fixed. A draft still saves.

**What an author does.** FROM `record.status == 'Confirmed'` TO `record.status == 'confirmed'`: write the option's value, which the message names, or drop the condition.
