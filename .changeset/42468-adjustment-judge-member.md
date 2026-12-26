---
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
---

feat(metadata-protocol): judging an adjustment of an app's permission set is its own protocol member, not a flag on the write

Clause-②: yes (widening)
Metadata-protocol: none

`ObjectStackProtocolImplementation` (`@objectstack/metadata-protocol`) gains `judgePermissionSetAdjustment({ name, packageId, item, userTextLocales? })`. It asks of a row the two checks `writePermissionSetAdjustment` asks of its content before storing it (a grant on an object nothing defines, and the type's authoring gate, which holds the agent ceiling), throws their refusal as the write would, resolves to nothing when the row is admitted, and never writes. The Setup door (`PUT /security/permission-sets/:name/adjustment`) looks for the member before it asks: on a protocol without it, a save and a dry run answer `503 SERVICE_UNAVAILABLE` with nothing saved.

Only for code written against a `next` snapshot, since no stable release carried them: `writePermissionSetAdjustment` no longer takes `judgeOnly`, and its `published` answer is `'written'` or `'deleted'`, never `'judged'`. Replace `writePermissionSetAdjustment({ name, packageId, item, parentVersion, judgeOnly: true })` with `judgePermissionSetAdjustment({ name, packageId, item })`; a call that deletes the row (`item: null`) was never judged and needs no ask.
