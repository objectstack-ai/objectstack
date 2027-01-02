---
'@objectstack/mcp': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
'@objectstack/objectql': patch
'@object-ui/console': patch
---

feat(mcp,runtime)!: a person confirms a bulk delete, or a delete the recycle bin does not keep, before an AI client's call runs it

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: follow-up #48371

**BREAKING** for an MCP client that deletes many records, or a record for good, by sending `confirm: true`. The flag came from the calling model, so a model that misread a request could empty a list before anybody saw it. It now only asks for these deletes:

- every `delete_records` call;
- a `delete_record` of a record the recycle bin does not keep: a platform object's record (`sys_`, `cloud_`, `ai_`), or any record on a deployment with no recycle bin;
- a `delete_record` past 5 by the same person within 10 minutes. Deletes an assistant makes for a person count as that person's.

FROM: `delete_records({ objectName, where, confirm: true })` deleted up to 200 records on the call.

TO: the person is asked first, and exactly the records they were asked about are deleted, as them, through the same delete rules:

- A client that supports MCP elicitation on a stdio connection asks them in place. Accept deletes; any other answer deletes nothing.
- Otherwise the call answers `status: "pending_confirmation"` with a `pendingId`, and the person decides in the app. Relay the message and do not send the delete again.
- A server with no pending-confirmation service, which the open edition is, or one whose service does not take deletes yet, refuses with `428 ACTION_CONFIRMATION_REQUIRED`, `details.reason: "no_confirmation_service"`, and deletes nothing. A person deletes the records in the app, or a program deletes them over REST.

A record changed since the person was asked stays, and the answer lists it in `changed`. A record the person may not delete themselves, where the door can tell beforehand, is left out of the question, and the answer says so. If the recycle bin would have kept the records when the person was asked and no longer does, nothing is deleted.

The agent skill a person downloads from the Console's Connect page says the same.

Not changed: one named business record over `delete_record` with `confirm: true` is deleted at once and goes to the recycle bin; the preview `delete_records` answers without `confirm: true`; the refusal of an AI service account; REST `DELETE`, `deleteMany` and the console.

**For a host that ships a pending-confirmation service.** `IActionConfirmationService.submit` can now be handed a `RecordDeleteConfirmationHandOff` (`kind: 'record_delete'`), and only when the service lists that kind in the new optional `accepts`. A service without `accepts` keeps getting actions only. Run an approved delete through `dispatchRecordDelete` (`@objectstack/runtime`), which answers per record: deleted, changed, not found or refused. A type that reads `submit`'s argument must narrow on `kind` first.

**For code that implements `McpDataBridge`.** The new optional `deleteDoor` (`McpDeleteDoor`) says which deletes are permanent and reaches the person. Without it every delete is treated as permanent and refused unless the client can ask.

<!-- adr-0087: not-required (no-migration-prescription) No metadata spelling changes: what is refused is a tool call an AI client makes at run time, and no rewrite of an app's source can answer it. -->
