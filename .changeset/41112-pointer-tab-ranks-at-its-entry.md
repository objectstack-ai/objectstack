---
'@object-ui/plugin-detail': patch
'@object-ui/app-shell': patch
---

fix(record-page): a record-pointer tab sits at the entry that names it, not at its child's bare entry

Clause-②: yes (widening)
Metadata-protocol: none

A record page whose `relatedLists` names a child twice, once bare and once as its record pointer (`['call', 'x', 'call.record_id']`, for a child `call` holding both a lookup to the object and a `referenceVia` pointer), now draws its tabs in the order written: `call`'s lookup list, `x`, then the pointer list. Before, the pointer tab was drawn right after the bare `call` entry, ahead of `x`, although the bare name does not name the pointer list anywhere else. The tab strip and the record-tabs editor now read an entry exactly as the related-list derivation does.

`relatedListEntryNames` accepts an optional `byFieldOnly` on the list it is asked about, and the record page's `related` option accepts the same flag; a list carrying it is named only by `child.field`. Both are optional additions: every existing caller keeps its behaviour. Nothing to migrate.
