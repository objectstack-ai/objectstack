---
"@object-ui/app-shell": patch
---

fix(app-shell): the record page draws the record the server served to a pending approver with no object read

Clause-②: no
Metadata-protocol: none

A pending approver may read the one record an approval request is about while their step waits, even without read on its object. The server served that record, but the record page showed only its id: the console's permissions answer grants no read on the object, so the page hid the title and every field the server had already filtered for this reader.

The record page now draws the served record when two things hold: the server answered the read of this record, and the loaded permissions answer grants no read on its object. Only that page's reads of that object are left to the server. Edit, delete, inline editing, export and actions stay gated as before, related lists of other objects and every other page are unchanged, and a reader whose answer grants the read keeps today's field-level hiding (objectstack#39709).
