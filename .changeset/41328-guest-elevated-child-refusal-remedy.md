---
'@objectstack/service-automation': patch
---

fix(automation): the refusal a guest-begun run meets when it starts a `runAs: 'system'` sub-flow no longer leads with a fix that fails before a decision

Clause-②: no
Metadata-protocol: none

A run that a guest began (a public web-to-lead form, say), or a run that names no user and that the server did not start as the system, is refused `PERMISSION_DENIED` (403) when a `subflow` or `map` step starts a sub-flow declared `runAs: 'system'`. The refusal told the author to declare the sub-flow `runAs: 'user'` first. Before a human decision such a run names no user, so that sub-flow's data steps are then refused too (`AUTOMATION_UNSCOPED_RUN_DATA_ACCESS`).

The refusal now leads with the fixes that hold for every run it covers: put the elevated steps in the entry flow itself (a record-change flow declared `runAs: 'system'` runs them), or start them from an entry a signed-in user or a schedule reaches. It says a `runAs: 'user'` sub-flow does the work only after a human decision, when it runs as the decider. The first sentence, the code and the status are unchanged, and nothing is admitted or refused differently.
