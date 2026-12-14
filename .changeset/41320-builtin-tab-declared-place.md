---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): the record page's tab row draws Attachments, Approvals and Activity where the object's `relatedLists` places them

Clause-②: yes (widening) — `DefaultPageColumns` (exported from `@object-ui/plugin-detail`) gains the optional member `timelineAt`
Metadata-protocol: none

A declared `relatedLists` already puts `sys_attachment`, `sys_approval_request` and `sys_activity` at their listed place in the record page's tab strip, and the Configure tabs editor on an installed object saves and shows that place. The laid-out record page's tab row, on a wide screen and on a phone, still drew all three after every related tab. It now draws each built-in tab after as many related tabs as the list puts ahead of it, less any of those the reader hid; the reader's own arrangement moves and hides the related tabs only. A wide pinned page opens on the first tab of the row, a built-in included. `buildDefaultPageColumns` names the Activity tab's place in a new optional `timelineAt` member, set only when the list places Activity ahead of a related tab.

Nothing changes for an object that declares no `relatedLists`, or that leaves the built-ins unlisted or at the end of its list: the related tabs come first, then Attachments and Approvals, then Activity last. A list that names Activity but leaves Approvals unlisted draws Approvals after Activity, as the tab strip always has.
