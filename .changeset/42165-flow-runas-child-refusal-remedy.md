---
'@objectstack/spec': patch
---

fix(spec): the flow `runAs` description now leads the elevated sub-flow refusal with remedies for a guest-origin run and a run that names no user, and keeps the `user` sub-flow for runs that name a user

Clause-②: no
Metadata-protocol: none

The `runAs` description on a flow lists the runs that may not start a sub-flow declared `system` from a `subflow` or `map` step. Its closing advice used to lead with "Declare the sub-flow user". That does not help a run that began for a guest, or a run that names no user, before any human decision: under `user` such a run still names no user, and its data steps are refused.

The advice now matches the runtime's own refusal message: put the elevated steps in the entry flow itself (a record-change flow declared `system` runs them), or start them from an entry a signed-in user or a schedule reaches. For a run that began for a guest or names no user, a sub-flow declared `user` does the work only after a human decision, when it runs as the decider; a run that names a user (an AI service account, a user whose kind cannot be read) can still declare the sub-flow `user`. Only the description text changes; nothing an author can write changes.
