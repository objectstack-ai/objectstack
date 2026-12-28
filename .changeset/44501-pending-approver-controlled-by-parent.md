---
'@objectstack/plugin-security': patch
---

fix(security): the pending approver opens the record under review when it is read through a parent they cannot read

Clause-②: no
Metadata-protocol: none

While an approval step waits on a person, they may read the one record the request is about. On an object whose `sharingModel` is `controlled_by_parent` they could not: the record answered 404 and lists left it out, unless they could read the parent record too, whatever grants they held on the object. They now read it by id, in lists and in counts, with its attachments and comments, and `explain` names the approval request.

- Read only. The step lets nobody edit or delete the record, or write a record under it.
- That record alone. The parent record and the other records under the same parent stay hidden. The record's own `controlled_by_parent` details follow the parent rule: an approver who already holds read on the detail object reads the details of the record under review.
- For the life of the step. The read ends when the step is decided, recalled or handed to someone else.
