---
'@objectstack/skills': patch
---

docs(skills): the data-hooks reference says an update whose every caller field is dropped writes nothing and runs no `afterUpdate`

Clause-②: no
Metadata-protocol: none
Skills-docs: this change is the skills text itself — `skills/objectstack-data/references/data-hooks.md`

An update whose every caller-supplied key a strip took (static `readonly`, a TRUE `readonlyWhen`, `formula`, primary key) is a no-op: no write, no stamp, no `afterUpdate`, roll-up or realtime event; by id it answers the current record, by predicate 0, and the drops are still reported. The data-hooks reference and the data-engine contract page now say so. Nothing in the platform changes.
