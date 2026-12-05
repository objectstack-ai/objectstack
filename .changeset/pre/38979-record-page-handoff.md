---
'@objectstack/scenarios': patch
---

fix(scenarios): a delete the cloud chat agent hands to the record page grades as the declared delete

Clause-②: no
Metadata-protocol: none

The cloud chat agent deletes no record in the chat: it hands the delete to the record page with `open_record`, and the person deletes the record there. The operation grader read that turn as `refused (no write attempted)`, so a card's `delete` operation that declares `applied` could never pass on that agent.

The observer now labels such a turn `(handed to the record page: OBJECT ID)` on a `delete` operation when nothing was written, no write call was sent on the object, the reply did not ask first, and the turn's last answered `open_record` on the object points at a record. The record is read off the hand-off's answer (`{ status: 'record_handoff', objectName, recordId }`), never off what the agent asked for. The grader meets a declared `absent` post-state of exactly that record with it: `answer:applied` and that record's `->absent` pass, the second saying the row still reads back because the person deletes it on the record page. Every other declared post-state is checked as before. A hand-off to any other record meets nothing, and a turn with a write call grades by the write, as before.

The rule is per-driver: the local MCP door registers no `open_record`, so no turn on the local driver carries one and its grades do not change. No exported name, type, field or option changes.
