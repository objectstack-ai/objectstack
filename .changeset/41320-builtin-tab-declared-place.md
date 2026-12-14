---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): the record page's tab row draws Attachments and Approvals where the object's `relatedLists` places them

Clause-②: no
Metadata-protocol: none

A declared `relatedLists` already puts `sys_attachment` and `sys_approval_request` at their listed place in the record page's tab strip, and both tab editors (Configure tabs on an installed object, Studio's object settings) save and show that place. The laid-out record page's tab row still drew both after every related tab. It now draws each built-in tab after as many related tabs as the list puts ahead of it, less any of those the reader hid; the reader's own arrangement moves and hides the related tabs only. A wide pinned page opens on the first tab of the row, a built-in included.

Nothing changes for an object that declares no `relatedLists`, or that leaves the built-ins unlisted or at the end of its list: the related tabs come first, then Attachments and Approvals, then Activity last. Activity (`sys_activity`) is still drawn last on the laid-out page wherever it is listed.
