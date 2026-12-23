---
'@objectstack/plugin-security': patch
---

fix(security): a Modify All holder can hand over a record they own but did not create

Clause-②: yes (widening)
Metadata-protocol: none

On a `private` or `public_read` object with an authored `update` policy and no declared `check`, a user with `modifyAllRecords` could edit a record they owned, but changing its owner answered `403` unless they had created it or the new record matched the policy. An ordinary owner with a transfer grant could do it. The holder now can too, for one record and in a filtered update, and the transfer `modifyAllRecords` implies is enough.

Unchanged: a declared `check` still bounds every update. A record the holder does not own, a record they reach only by an `edit` share or a queue, a write made on another user's behalf, and delete all keep their answers.
