---
'@objectstack/plugin-audit': patch
---

fix(plugin-audit): the audit log stops recording AI chat messages (`ai_messages`) and the AI-governance ledger (`sys_ai_audit_log`); AI conversations stay audited

Clause-②: no
Metadata-protocol: none

Two consumers can notice: an export of the audit log, and a SIEM stream that forwards `sys_audit_log` inserts, no longer receive a row per stored AI message or per governed AI tool call, refusal or write hold. The transcript itself (`ai_messages`) and the AI-governance ledger (`sys_ai_audit_log`, with its own export and its own SIEM stream) are unchanged and remain where those are read. Rows already stored stay: nothing is deleted or migrated (ADR-0057: an exclusion only stops creating rows).

The two names join the writer's closed exclusion list (`SKIP_OBJECTS`, exported as `AUDIT_EXCLUDED_OBJECTS`) under a third reason: the AI assistant's own record of its turns, written by the AI service under the system context with no person on the row. Before, each question cost several ledger and activity rows naming no one, a full copy of each message among them, and a deleted conversation's text stayed readable in the ledger. A conversation's create, rename and delete (`ai_conversations`) are a person's acts through the data door and are still recorded, as before (maintainer ruling D on #39273).

Because the list is shared, the same two objects also leave the record-view audit (`read-audit`: an opt-in naming either is refused with a warning) and the parent enumeration of the ledger's and the activity stream's read gates. Of the rows already stored about these two objects, a ledger row is still served to a holder of the audit capability (`view_all_audit_log`, administrators by default) and no longer to a reader the gate narrows, and an activity row is no longer served to any reader (that gate exempts no one); system-context reads are not narrowed. No spec key and no object-level flag are added.
