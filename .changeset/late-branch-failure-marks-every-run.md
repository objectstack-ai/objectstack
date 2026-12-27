---
'@objectstack/service-automation': patch
---

A flow no longer completes without the result of a run below it that failed because of a late branch.

A run can park on one branch while another branch is still running. When that branch then has to park too, the run fails, and the runs that wait for it are failed one after another. They are now failed the same way as after any other nested failure: each one is held until the run above it has been failed too. Before, a resume of the outermost run that came in between could complete it as if the call had returned nothing. Such a resume is now refused with `RESUME_IN_PROGRESS`. A run above that does not store its pause within 10 seconds is held as well, and `cancelRun` ends it.

Clause-②: no
Metadata-protocol: none
