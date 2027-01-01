---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the history and the diff answer for the one enabled package

Clause-②: yes (widening)
Metadata-protocol: none

- Where one enabled package and one disabled package hold an item of the same name, `GET /meta/:type/:name/history` and `/diff` naming no package now answer for the enabled one, as the item itself does. They used to answer `409 RESOURCE_CONFLICT`. With two enabled packages both still answer `409`, and so does a rollback beside a disabled package.
- One answer that was not a refusal changes too. Where the enabled package only ships the item in code and the disabled package stored the only row, the two requests used to list the disabled package's versions under the enabled item. The history is now empty and the diff compares nothing. The disabled package's versions are not shown over HTTP until that package is enabled again: nothing stored is touched, and enabling it brings them back.
