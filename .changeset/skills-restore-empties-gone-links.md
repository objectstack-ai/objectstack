---
'@objectstack/skills': patch
---

docs(skills): `objectstack-api` and `objectstack-data` say that a restored record loses its optional links to records that are gone

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only. The behaviour shipped with the recycle bin change that added `emptied` to the answer of a restore.

- `objectstack-api`, trap 3: the answer's `emptied` lists each optional link that lost a record, as `{ object, id, field }`.
- `objectstack-data`, `references/data-hooks.md`: `beforeRestore` is handed the record with those links already cleared.
