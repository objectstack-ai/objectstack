---
'@objectstack/plugin-security': minor
'@objectstack/spec': patch
---

feat(security): members delete the tasks and notes they own

Clause-②: no
Metadata-protocol: none

A rank-and-file organization member can now delete a built-in task (`sys_task`) or note (`sys_note`) they own (`owner_id`: the creator unless the record was transferred). The assignee of a task, who reads and edits it, is refused its delete (`403 PERMISSION_DENIED`), and any other member is answered as if the record did not exist (`404 RECORD_NOT_FOUND`).

The grant is a new platform permission set, `member_owned_work` ("Member — Delete Own Tasks and Notes"), which the built-in `org_member` position names. It carries `allowDelete` on the two objects only, under an `owner_id` delete policy. It is not a bit on `member_default`, because delete is a bit the `everyone` anchor forbids. External members and agents do not gain it; organization administrators already delete through their own set.

The delete is permanent: platform objects do not enter the recycle bin, and the console's delete confirmation already says a platform record's delete cannot be undone.
