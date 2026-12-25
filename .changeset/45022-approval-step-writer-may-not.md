---
"@objectstack/lint": patch
"@objectstack/metadata-protocol": patch
---

feat(lint): saving an approval flow says when a step may not be allowed to write

An approval flow that runs as the user changes whose rights it has as it goes: the steps before the first approval run as the person who started it, and the steps after an approval run as the approver. When the last approver may read a record but not edit it, the step that writes the decision back is refused, and the record stays in approval. Nothing said so at save.

- New advisory `flow-decider-write-ungranted`, on `os validate`, `os build`, `os lint` and when a flow is saved. It names the step, whose rights it runs with, and the two fixes: set Run as to System, or grant the right in a permission set. It reads object permissions and field permissions.
- Saving a permission set returns the same advisory for each live flow of its package that the change breaks. A flow that already had the problem is not reported again.
- It is always a warning. No save, build or publish is refused.
- An approver named by position is read through the position's `permissionSets`, with the sets everybody holds: those of the `everyone` position, or on the command line the first set marked `isDefault`. A position that names a permission set from elsewhere is not judged. For any other approver the check cannot tell which sets the person holds, and it warns only when no set that reads the object allows the write.

`@objectstack/lint` exports `validateDeciderWriteUngranted` and `FLOW_DECIDER_WRITE_UNGRANTED`. `runRuntimeAuthoringRules` accepts `servedPositions` and `subjectPermissions`, both optional.

Clause-②: yes (widening)
Metadata-protocol: none
