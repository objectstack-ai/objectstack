---
'@objectstack/skills': patch
---

docs(skills): a record number nobody types is an autonumber, and a param that borrows a hidden field hides its action

Clause-②: no
Metadata-protocol: none

Two sentences, from two rows of a scenario round:

- **`objectstack-data`, `rules/field-types.md` § Choosing a type.** A record number nobody types (`REQ-0042`) is `autonumber`, never unique text: a person who sees only some rows cannot know which numbers are taken. The skill named `autonumber` only as a row of its type table.
- **`objectstack-ui`, `rules/actions.md` § Action Parameter Patterns.** A caller who may not read the field a param borrows is not shown the action, and a run answers the `404` of an unknown name ("has no declaration"). If that caller should run it, the way out is to grant the field, or to give the param its own `name` and `type`; if not, the `404` is the intended answer. The action does not need declaring again.

Each file pays for part of its sentence by deleting one it said twice, and grows by the measured rest. One eval case covers each sentence.
