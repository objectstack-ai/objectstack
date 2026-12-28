---
'@objectstack/spec': minor
'@objectstack/plugin-sharing': minor
---

feat(sharing): a share row can name a business unit alone, and the server says at boot how it stores grants to a business unit

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — `sys_record_share.recipient_type` is a column the platform writes, taught nowhere in `skills/**`; an app author names a business unit in a sharing rule, whose words do not change

First step of storing a sharing rule's grant to a business unit as one row for the unit (ADR-0170). **What anyone can read or edit does not change**: no server writes such a row yet, and none reads one.

- `RecordShareRecipientType` and the `sys_record_share.recipient_type` select gain `business_unit`: that unit alone, beside `unit_and_subordinates`, the unit with every unit under it. The label is translated in every shipped language. `grant()` still takes a `user` only; for `business_unit` it refuses with the sharing rule to write instead, as it does for the other non-person recipients.
- At boot the sharing plugin logs one line at `info` that says how a rule's grant to a business unit is stored, and why. Today it is one grant per person (`person rows`) on every database, as before. No environment variable, setting or plugin option changes that.
