---
'@object-ui/app-shell': patch
---

fix(app-shell): the record's Approvals tab draws a pending approver as a user reference, linked like the owner field

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who opens the Approvals tab of a record with a pending approval request.

The "Waiting on" list now draws each pending person the way the record page draws a user field: the name the approvals service gives, as a link to the user that opens on click and shows the user's card on hover. If the service gave no name, the user lookup the field uses names the person. The raw id is shown only when nothing can name the person, and it carries the "unresolved reference" mark. A position seat keeps its label and is not drawn as a user.
