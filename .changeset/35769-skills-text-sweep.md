---
'@objectstack/skills': patch
---

docs(skills): weekly skills text sweep — six shipped passages now say what the platform does

Clause-②: no
Metadata-protocol: none
Skills-docs: this change is the skills text itself — `skills/objectstack-platform/references/operations.md`, `skills/objectstack-data/rules/field-types.md`, `skills/objectstack-data/rules/relationships.md`, `skills/objectstack-data/references/data-hooks.md`, `skills/objectstack-automation/references/state-machines-and-approvals.md`

- `os deploy` exit 1 (operations): names the `429 RATE_LIMIT_EXCEEDED` install limit (wait the `Retry-After` seconds) and the `413` publish cap (default 16 MiB).
- Formula fields (field-types): `returnType` lists `'percent'`, a fraction unless `max` is above 1.
- Master-detail inline edit (relationships): the smart default picks `form` for one form-only field, two or more file / image / avatar fields, or more than 8 editable fields; a lone file or image stays in the grid.
- Record lock read (state machines and approvals): answers `lockSource` (`'record'` or `'master'`) on a locked row.
- Change Owner (relationships): `os validate` and lint refuse a `cascade` the dialog never offers.
- Hook refusals (data-hooks): the 500-character `userMessage` cut and `details.refusals` hold on every host, not only `@objectstack/rest`.

Nothing in the platform changes. Each file stays at its token ceiling; the additions are paid on the same page, by cutting restated text and asides and folding multi-line example objects to one line.
