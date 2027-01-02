---
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
---

fix(approvals)!: a resubmit holds the request it sends back into review, and the rejection at the revision limit follows `outcomeNotice`

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill describes two calls at once, the revision limit or `outcomeNotice`

**BREAKING** for a caller that sends a second `resubmit`, or a `recall`, while a `resubmit` of the same returned request is still being carried out. That call was taken, and the first one could then answer `RESUME_FAILED` although it had taken the request first. The later call is now refused `409 INVALID_STATE` with nothing recorded, and the first one takes effect. Read the request again after the `409`: the new round is open, or the request is still `returned` and takes the call again.

- `sys_approval_request` has a new nullable column, `resubmitting_since`, which the schema sync adds. It is set while a resubmit is being carried out and is empty otherwise.
- If the server stops in the middle of a resubmit, the request takes a resubmit or a recall again ten minutes later.
- An approval step with `outcomeNotice: 'flow'` or `'flow_on_reject'` no longer sends the platform's "Approval auto-rejected" notice when a request is rejected because it was sent back too often (`maxRevisions`). The flow's own notice is the only one. With the default, the platform's notice goes out as before.
- `@objectstack/spec`: the comments on `outcomeNotice`, `resubmit`, `recall` and `continueRestoredRun` say so. No schema changes.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is the answer to a call that arrives while another call is carrying out a resubmit of the same request -->
