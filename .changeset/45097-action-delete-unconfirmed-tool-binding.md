---
'@objectstack/lint': patch
---

fix(lint): `action-delete-unconfirmed` sees a deleting action a tool record binds

Clause-②: yes (widening)
Metadata-protocol: none

The advisory rule also treats an action as open to AI when a tool record of the same stack binds it (`binding.type: 'action'`, matching `objectName` and `name`), unless the record declares `requiresConfirmation: true`. The finding names the tool record.
