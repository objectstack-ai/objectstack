---
'@objectstack/service-automation': patch
---

fix(automation): a nested run that fails while it is resumed by its own id fails the runs that wait for it

Clause-②: no
Metadata-protocol: none

A flow can call a flow that calls a third one, which waits for an answer. When the answer was sent to the middle run by its own id and the third flow then failed, the middle run failed with it, but the run above stayed parked and nothing was logged. The next resume of that run completed it without the result.

Every run above now fails too, as it does when the answer is sent to the run at the top. The same holds for a middle run whose flow no longer exists: a resume of it by its own id fails it, and now also the runs that wait for it. While the middle run is failing with the third flow, a resume of the run that called it is refused with `RESUME_IN_PROGRESS`, in every process.

The runs that failed this way are repaired together: `restoreConsumedSuspension` on any of them parks them all again, except after a flow that no longer exists, which nothing can continue. A middle run that was cancelled while the third flow was still failing now stays recorded as cancelled.
