---
'@object-ui/app-shell': patch
'@objectstack/plugin-security': patch
---

fix(approvals): a pending approver whose only read of the record comes from the approval sees the submitted fields on the request page

Clause-②: no
Metadata-protocol: none

Who sees it: an approver whose permission sets grant no read on the object they approve, and who reads the record only because an approval step is pending on them.

- **The request page draws the submitted record.** When the object's definition is served, the page used to filter the snapshot again by the approver's own permissions. Those grant no read of the object, so every field was dropped and the left pane stayed blank. The page now draws the snapshot as the server served it: the server has already removed the fields this reader may not read. Field permissions still narrow the page for a reader whose permission sets do grant read of the object.
- **No blank pane.** When the reader's field permissions leave no submitted field to draw, the page shows "You don't have access to this object's fields; ask an administrator." instead of an empty pane.
- **Access explanation.** For a read granted by a pending approval, the `object_crud` layer's detail now opens with that grant ("read on 'X' is granted via approval request N: …") and says after it that no permission set grants the read. It used to open with the permission sets' denial.
- The record page (`/<object>/record/<id>`) is unchanged here.
