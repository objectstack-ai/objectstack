---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: a page is refused when the condition of one tab, or another condition inside a component, can never be evaluated (`page-predicate-never-evaluates`)

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill says such a condition is accepted)

<!-- adr-0087: registered page-tab-condition-never-evaluates-refused -->

**BREAKING** accept-set narrowing at the page save (Studio, REST `PUT /api/v1/meta/page/NAME`, MCP) and in `os validate` / `os build` / `os lint`.

- **Before.** The page saved with no finding. The console then hid the tab from every viewer; the other conditions fell back to a fixed answer, whatever the record held.
- **Refused now** (error; the save answers `422 INVALID_METADATA`): a condition that is not valid CEL (`record.a >`), calls a function the engine does not register (`nope(1) > 2`), gives `has()` something other than a field selection, or mixes value types that never fit together (`1 + "x" > 2`, `record.?a > 1`), written
  - on one tab of a `page:tabs` (`properties.items[].visibleWhen`), under the four `visibility-predicate-*` rules a component's own `visibleWhen` already has;
  - on the other conditions inside a component's `properties`, under the new rule `page-predicate-never-evaluates`:
    - `visible` of a `record:alert`;
    - `visible` and `disabled` of an `action:*` block and its members;
    - `visible` of a parameter of an `element:button`'s `action`, and `visibleWhen` of that parameter's options;
    - `conditionalFormatting[].condition` of an `object-grid`, `list-view` or `object-kanban`;
    - `bulkActionDefs[].visible` of an `object-grid` or `list-view`;
    - `visibleWhen` / `readonlyWhen` / `requiredWhen` of the sections, inline fields, inline options and inline grid columns of an `object-form` or an `object-master-detail-form`.
- **Not changed.** A condition that fails only for some viewers or some data is accepted. A name is not judged here: a tab reads the record's fields without a prefix. A text that holds `${` is not judged. The line columns of a `record:line_items` and of an `object-master-detail-form`'s `details` keep `page-grid-column-condition-invalid`. Stored pages keep loading; only the next save is judged.

**What an author does.** FROM `record.a === 1` TO `record.a == 1`; FROM `record.?total > 1` TO `has(record.total) && record.total != null && record.total > 1`; FROM a comparison of a number with a text TO a comparison of values of one type. `@objectstack/lint` also exports the rule id as `PAGE_PREDICATE_NEVER_EVALUATES`.
