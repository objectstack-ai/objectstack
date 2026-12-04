---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): Setup → Record Shares and the sharing rule pages mark a recipient who cannot open the shared object at all

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator reading Setup → Record Shares, a share's own page, or a sharing rule whose recipient is a named user.

- **A share or a rule could look granted and do nothing.** A record share or sharing rule widens which rows a user reaches; it never grants the object. A user whose permission sets grant no read on the object still could not open a shared record, and nothing on screen said so.
- **The recipient cell now carries a mark** ("Cannot open Repair Order", with the remedy in its tooltip: assign a permission set that grants read on the object) when the served access-explain door answers a positive denial at the object-permission layer: `decidedBy: 'object_crud'` for a share's record, the `object_crud` layer's `denies` for a rule's object. The object is named by its label.
- **Nothing changes otherwise.** A viewer the explain door does not admit, a failed ask, or any other answer draws the cell exactly as before. The mark follows the permission sets: once a set granting read is assigned, the next page drawn shows none.
- **Cost:** one explain call per page per (user, object), batching the page's record ids under the server's 200-id cap.
- Nothing is said at save time; a sharing rule or share still saves as before.
