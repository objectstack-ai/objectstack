---
'@objectstack/service-automation': patch
---

fix(automation): a pause the engine drops before storing it is released to the node that raised it

Clause-②: no
Metadata-protocol: none

Who sees it: approvers and submitters on flows that fan out an approval step beside a branch that also pauses (a sub-flow whose child waits on a timer, for example), and anyone whose pausing node arms something on entry.

- **Before:** a run parks at one place only. When a branch's pause could not be carried (a second branch paused beside it, a pause before a later branch, a pause inside a loop or other region body, or a pause arriving after a sibling had already failed the run), the engine failed the run but never told the node whose pause it dropped. An approval step in that position left its request `pending`, in the approver's inbox, with a decision answering `409 RESUME_TARGET_LOST`, until the dead-run sweep's next pass; a `wait` step left its wake-up job armed.
- **Now:** each such pause is released to its node with the reason `failed`, through the same release a stored pause gets when the engine ends its run. The approval step closes its request at once (`recalled`, the timeline naming the failed run), and a `wait` step drops its wake-up job. A pause the run did store is still released once, when the run ends, and never a second time.
- With `@objectstack/plugin-approvals` this completes the change that closes a request when the engine fails or cancels its run: the case that changeset left to the dead-run sweep is now covered too.
