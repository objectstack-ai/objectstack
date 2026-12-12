---
'@objectstack/spec': minor
'@objectstack/plugin-approvals': minor
'@object-ui/app-shell': patch
'@objectstack/objectql': patch
'@objectstack/core': patch
'@objectstack/runtime': patch
'@objectstack/trigger-record-change': patch
---

feat(approvals): a request that ends without its approval puts the record back to its values before the save that started it (`restorePriorValues`, default on)

Clause-②: yes
Metadata-protocol: semantic — the default of a new key changes what every published update-started approval does.

**Behaviour change for update-started approvals:** with the default `restorePriorValues: true`, an approval started by an update of a record now puts back the fields that save changed when the approval ends without being approved. Set `restorePriorValues: false` on the approval node to keep the submitted values, as before.

What is new (ADR-0019 amendment R1 to R8):

- **The node key.** An `approval` node may declare `restorePriorValues` (boolean, default `true`), beside `lockRecord`. The flow designer's approval panel offers it as a checkbox, checked by default, with its Chinese label and help.
- **When the record is put back.** A reject at any step (by an approver, by the revision limit's automatic reject, by an escalation's `auto_reject`), a recall (by the submitter, by an administrator's override, from the revise window), and an approval the platform abandons (the dead-run sweep, the close of a request whose run the engine ended, an approval abandoned between two steps). Never on an approve, a send-back or a cancel.
- **What is put back.** Every field the starting save changed, as the approval holds them, earliest value first. A field another writer changed while the request was pending is kept. A value the object declares closed is not written. A value already there is not written again. Values are compared as stored, so a date, a datetime, a decimal or a multi-select read back in another spelling is not taken for a change. A recall from the revise window also puts back the window's first changes.
- **How it is written.** One update of the record, attributed as the status mirror's write is, conditional on the values it decided on (an edit in between is read again). The object's rules and hooks run as on any update, and other flows bound to the object start off it. A refusal puts nothing back and the reject or recall stands.
- **It is the approval's own write.** The restore does not start a run of the approval's own flow, the flow the triggering save started: an approved 30% discount raised to 40% and rejected goes back to 30% without opening a new approval. Every other flow bound to the object, every hook, the audit log and every recompute see an ordinary update (the restore does not use `skipTriggers`). The update carries, as provenance, the request it restores and the approval's own flow, read off the approval's root run as the restore is written: `ExecutionContext.approvalRestoreRequestId` and `approvalRestoreFlowName`, surfaced to hooks as `HookContext.provenance.approvalRestoreRequestId` and `approvalRestoreFlowName`, in-process and in lowered hook bodies alike. Only the approvals plugin sets them, and they grant nothing; a write a hook makes through its `ctx.api` while the restore runs does not carry them. Where the root run cannot be read, no flow is held back and the plugin logs a warning.
- **What it tells.** One `restore` row on the request's trail (no actor), naming the fields put back and the fields skipped with their reason (`moved`, `closed_value`, `not_landed`) and any refusal. The decide, recall and send-back answers carry `restore` (additive). Where nobody is at the door, the organization's administrators are told of a refused restore. A request opened before prior values were recorded, or whose values could not be read, restores nothing and says which.
- **New contract members.** The audit kind `restore` (`APPROVAL_ACTION_KINDS`), `ApprovalRestoreOutcome`, `APPROVAL_RESTORE_SKIP_REASONS`, `APPROVAL_RESTORE_NOT_RECORDED_REASONS`, and the `restore_outcome` column of `sys_approval_action`. The field names a request's answer and trail row carry are served only to a reader who may read those fields.
- **The pre-image is the engine's.** The approval node now reads the pre-image of the starting save from the run's context, never from the flow variable `previous`, so no node of the flow changes what is put back.
