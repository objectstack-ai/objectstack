---
'@objectstack/skills': patch
'@objectstack/spec': patch
'@objectstack/mcp': patch
---

docs(skills): the restore hook events, `rateFrom` and two refusals are taught where an agent writes them

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only. Nothing an author can write changes, and no check is added.

- `content/docs/automation/hooks.mdx` and `hook-bodies.mdx` say when `beforeRestore` and `afterRestore` run, that `beforeRestore` can refuse a restore and cannot change the record, what `ctx` holds on each, where the record's id is, and what a throw takes back, also when the objects are on two datasources. The overlap recipe says to list `beforeRestore`.
- `@objectstack/spec`: the comment on `input` of a hook body's context says where the record's id is on each event. The type does not change.
- `objectstack-data`, `rules/field-types.md`: `homeAmount.rateFrom` makes a reversal take the rate its original stored, with what a write refuses. Two eval cases are added: one rule that holds on create and on restore, and a bill with its reversal.
- `objectstack-automation`: a `runAs: 'system'` flow or a job that updates or deletes a record of an append-only object is refused.
- `objectstack-ask`: `selection.dateGranularity` buckets a date that is listed in `selection.dimensions`. `@objectstack/mcp` serves the same text at `GET /mcp/skill`.
