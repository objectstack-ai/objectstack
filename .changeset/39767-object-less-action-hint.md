---
'@objectstack/lint': patch
---

fix(lint): an action that writes `objectName: 'global'` is told to remove the key

Clause-②: no
Metadata-protocol: none

`global` is the key the runtime files an action without an object under, not an object. Written out it is refused by `object-reference-unknown`, as before, but the fix line asked for one of the stack's objects. It now says to remove `objectName`, which is how an action that belongs to no object is written. Nothing else is accepted or refused than before.
