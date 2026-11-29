---
'@objectstack/plugin-approvals': patch
---

feat(approvals): a flow or an object that an approval could not open on is refused where it is published (ADR-0162 Execution item 7, reported at authoring)

Clause-②: yes (widening)
Metadata-protocol: none

Widened: `ApprovalService` gains `judgePublishedItem(item)`. The plugin's message catalog gains the sentence `approvalPublishRefusedLead` in all 11 locale packs.

At kernel:ready the plugin adds publish gates for `flow` and `object` beside the owners' gates. They judge a write that goes `active` by the conditions an approval opens on (the check at an approval's first request, ADR-0162 D5), as the engine will hold things once the write lands.

- **A flow.** It is judged as an approval's root, together with every flow that calls it through a `subflow` or a `map`, to any depth, with the written body in place. The walk up the callers ends on a flow that calls itself and on flows that call each other. It stops after 64 roots: past that, nothing is refused for the cap, and one warning says so.
- **An object.** Every flow that can start on one of its records, or maps over them, is judged with the written object in place. Only gaps on the written object are reported.
- **A package publish.** The batch's other objects and flows are read in place of the live ones of the same name. A package that declares `closedStates` and repairs the flow it closes on in the same publish goes through, whichever draft is promoted first.

The refusal is a 400 `VALIDATION_FAILED` that names the item, then gives one sentence per gap: the flow, the step, the object, the field and what is missing, in the first locale the write door states. These are the same sentences an approval's first request is refused with.

Not refused at publish:
- a draft (it is judged when it is promoted);
- a flow that a node calls and the engine does not hold;
- a host with no `job` service (the first request still refuses both);
- an application in which no object declares `closedStates`, where nothing is read.

A judge that fails is logged, and the write goes ahead. The rule stays the refusal at the approval's first request: the objects and the flows are published apart, and only that request has them all in hand.
