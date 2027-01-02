---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: a page, form or app is refused when a display condition in it can never be evaluated (`visibility-predicate-type-fault`)

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill says such a condition is accepted)

<!-- adr-0087: registered display-condition-never-evaluates-refused -->

**BREAKING** accept-set narrowing at the page, form and app save (Studio, REST `PUT /api/v1/meta/TYPE/NAME`, MCP) and in `os validate` / `os build` / `os lint`.

- **Before.** The item saved with no finding. The console then hid the page component or the navigation entry from every viewer, or showed the form section or field to everyone, because the condition could not be evaluated.
- **Refused now** (error; the save answers `422 INVALID_METADATA`):
  - on a page component's, a form section's and a form field's `visibleWhen` (on a form bound to an object), and on a navigation entry's `visible` (`navigation[]`, `areas[].navigation[]` and every `children`): value types that never fit together, such as `1 + "x" > 2`, `type == 'grid'` or `record.?total > 1`, under the new rule `visibility-predicate-type-fault`;
  - on a navigation entry also, as pages and forms already were: a function the engine does not register (`visibility-predicate-unknown-function`), and `has()` over anything but a field selection (`visibility-predicate-has-argument`).
- **Not changed.** A condition that fails only for some viewers or some data is accepted, and so is one the engine still answers. Stored metadata keeps loading; only its next save is judged.

**What an author does.** FROM `record.?total > 1` TO `has(record.total) && record.total != null && record.total > 1` (`data` in place of `record` for a navigation entry's `dataSource`); FROM `type == 'grid'` TO `record.type == 'grid'`; FROM a comparison of a number with a text TO a comparison of values of one type. `@objectstack/lint` also exports the rule id as `VISIBILITY_PREDICATE_TYPE_FAULT`.

The other findings about a page component's condition now say what the console does: it hides the component from every viewer. They said the element always renders, which is true of a form section and field only.
