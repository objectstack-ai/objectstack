---
'@objectstack/rest': patch
'@objectstack/objectql': patch
---

The record page payload (`POST /data/:object/:id/page`) now times each part it reads as its own `Server-Timing` member (`page-record`, `page-related`, `page-field-access`, `page-explain`, `page-approvals`, `page-data-lock`, `page-discussion`, `page-activity`, `page-attachments`, `page-timeline`), so a reading of a slow record page names the part that held it instead of one total. The members appear only where request timing is already collected and disclosed (`OS_SERVER_TIMING`, or an administrator's `X-OS-Debug-Timing`).

A read that asks for no rows (`limit: 0`, as a count-only list read, the record page's timeline count and the Console's footer probe send it) now answers without a driver round trip: every driver answers it with no rows, so the statement only ever cost its round trip. Hooks, the middleware chain and the boundary composition still run, and the count beside it is unchanged. On a store whose statements queue one after another, the record page's follow-up request issues 8 fewer statements.

Clause-②: no
Metadata-protocol: none
