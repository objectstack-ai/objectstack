---
'@objectstack/service-automation': patch
---

A flow no longer completes without the result of a failed step several calls below it.

When a nested run fails, the runs that wait for it are failed one after another. Each of them is now held until the run above it has been failed too, and so is a run that is ended because its flow is no longer registered. Before, a resume of the outermost run that came in between, or after it had been slow to store its pause, could take it past the call and complete it as if the call had returned nothing. Such a resume is now refused with `RESUME_IN_PROGRESS`, and `cancelRun` ends a run the failure could not reach.

Clause-②: no
Metadata-protocol: none
