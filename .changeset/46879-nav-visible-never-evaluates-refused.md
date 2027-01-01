---
'@objectstack/lint': minor
'@objectstack/spec': patch
---

fix(lint)!: an app is refused when a navigation entry's `visible` condition can never be evaluated (`visibility-predicate-type-fault`)

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill says such a condition is accepted)

<!-- adr-0087: registered app-nav-visible-never-evaluates-refused -->

**BREAKING** accept-set narrowing at the app save (Studio, REST `PUT /api/v1/meta/app/NAME`, MCP) and in `os validate` / `os build` / `os lint`.

- **Before.** The app saved with no finding, and the console hid the entry from every viewer, because it hides an entry whose condition cannot be evaluated.
- **Refused now** (error; the save answers `422 INVALID_METADATA`), on `navigation[]`, `areas[].navigation[]` and every `children`:
  - value types that never fit together, such as `1 + "x" > 2` or `data.?total > 1`: the new rule `visibility-predicate-type-fault`;
  - a function the engine does not register: `visibility-predicate-unknown-function`, as on a page;
  - `has()` over anything but a field selection: `visibility-predicate-has-argument`, as on a page.
- **Not changed.** A condition that fails only for some viewers or some data is accepted. A page component's and a form's `visibleWhen` are judged as before. A stored app keeps loading; only its next save is judged.

**What an author does.** FROM `data.?total > 1` TO `has(data.total) && data.total != null && data.total > 1`; FROM a comparison of a number with a text TO a comparison of values of one type. `@objectstack/lint` also exports the rule id as `VISIBILITY_PREDICATE_TYPE_FAULT`.
