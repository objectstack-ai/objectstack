---
'@objectstack/plugin-approvals': patch
---

fix(approvals)!: an app's automation no longer writes an approval request directly

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — the automation skill already tells an author never to write `pending_approvers`

**BREAKING** for an app whose flow, hook, action body or scheduled job runs as the system and updates a `sys_approval_request` row. The write used to land. With a new name in `pending_approvers`, neither that person nor the approver before them could decide the request. With `status: 'approved'`, the request closed while its flow kept waiting. Every such update, of any field, is now refused `403 PERMISSION_DENIED`, and nothing is written. The `message` names the step to use, and the `userMessage` tells the person who set it off, in their language, to open the request.

**What an app does.** To hand a waiting approval to somebody else, use the `approval_reassign` step in a flow:

- FROM `{ type: 'update_record', config: { objectName: 'sys_approval_request', filter: { id: REQUEST }, fields: { pending_approvers: 'NEW' } } }`
- TO `{ type: 'approval_reassign', config: { to: 'NEW', from: 'OLD' } }` in a flow that runs on the record under approval

A hook, an action body or a job does the same by leaving the hand-over to such a flow. A person approves or rejects on the request itself. To keep a value of your own about an approval, store it on your own record.

- **Not changed:** the `approval_reassign` step, the actions on a request, the platform's own writes, and the delete of a record that a request refers to.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is a runtime write by an app's automation to the approval engine's own table -->
