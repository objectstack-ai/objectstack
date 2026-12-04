---
'@objectstack/plugin-sharing': patch
---

feat(plugin-sharing): Setup → Record Shares names the object each grant is about

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator on Setup → Record Shares (`sys_record_share`).

- **The All view gains an Object column** right after Record, and the By Object view now opens with it. The cell draws the object's icon and label (for example 联系人 / Contact), never its API name, so a row reading a person's name says which kind of record was shared.
- `sys_record_share.object_name` declares the `object-ref` display widget, the declaration `sys_assignment_rule`, `sys_webhook` and `sys_notification` already carry on their object-name text fields. A display hint only: the stored column, the read-only data API and every other view are unchanged, and no view groups on the column.
