---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): Configure tabs on an object of a self-built app moves Attachments, Approvals and Activity, and shows each where the record page draws it

Clause-②: no
Metadata-protocol: none

The record page draws a built-in tab (`sys_attachment`, `sys_approval_request`, `sys_activity`) where the object's `relatedLists` names it. On an installed object the Configure tabs editor already moved the built-in tabs and showed them there. On an object of a self-built app it still showed them fixed at the end of the row, with the tooltip "The platform draws this tab last", so an object whose list placed a built-in among its related lists looked different in the editor and on the page.

The editor now opens each built-in tab where the page draws it, and lets the administrator drag it among the related tabs. The save writes it by name at that place in the object's `relatedLists`. Approvals and Activity cannot be hidden; leaving one out of the list never hides it. Attachments can still be hidden, and when shown again it comes back after the related tabs. An unlisted Approvals tab or Activity tab that stays at the end is not written, because the page already draws it there, so Activity stays last when the list does not name it. The Attachments tooltip now reads "A built-in tab can be moved or hidden, not renamed." in every language pack.
