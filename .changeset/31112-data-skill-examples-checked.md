---
'@objectstack/skills': patch
---

docs(skills): more of objectstack-data's examples are type-checked, and none of its files grows

Clause-②: no
Metadata-protocol: none

The fenced TypeScript examples of `objectstack-data` are what an agent copies when it models data. Fourteen more of them now compile against `@objectstack/spec` in the example check, so a renamed export or a changed key turns the check red instead of shipping:

- **`rules/field-types.md`.** Select options, the currency configuration and a filtered lookup are typed `Field.*` calls, and the formula literal is typed `Field`.
- **`rules/relationships.md`.** The master-detail, junction and tree objects carry their import.
- **`rules/security.md`.** The row-level-security policies sit in a `definePermissionSet` call.
- **`rules/validation.md`.** `closedStates` sits on a compiled object.
- **`rules/datasources.md`, `references/examples-objects.md`.** The federated object and the search-mirror object carry their import.
- **`references/data-hooks.md`.** The organization read is typed against `HookContext`, the declarative registration carries its import, and the read-masking handler no longer annotates `any`.

Key fragments that could not be compiled in place are now inline code in their own sentence, or stay fenced with one sentence per file saying the check skips them. Each file is the size it was: the marks and imports are paid for inside the same file. No rule is removed, and nothing an author can write changes.
