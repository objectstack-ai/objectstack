---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): the names an approver expression reads are nested by the flow engine's rule

Clause-②: no
Metadata-protocol: none

An approval step nests the run's dotted variable names (`get_rec.record`) for its `expression` approvers, which read them as `vars.*`. It now nests them by the rule a flow's conditions already follow (`scope-key-segments.ts`): the same containers, and the same skipped segments (`SCOPE_KEY_SKIPPED_SEGMENTS`). Every name a flow can declare reads as before.
