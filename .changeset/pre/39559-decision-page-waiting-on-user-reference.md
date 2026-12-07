---
'@object-ui/app-shell': patch
---

fix(app-shell): the approval decision page's "Waiting on" row draws a pending approver as a user reference, linked like the owner field

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who opens an approval request's decision page while the request is pending.

The "Waiting on" row now draws each pending person the way the record's Approvals tab and the record page's user fields do: the name the approvals service gives, as a link to the user that opens on click and shows the user's card on hover. If the service gave no name, the user lookup names the person. The raw id is shown only when nothing can name the person, in full, with the "unresolved reference" mark, where it used to be shown shortened. A position, team or other seat keeps its label and is not drawn as a user.
