---
'@objectstack/service-automation': patch
---

fix(automation): the reason a flow is not armed for a call that parks on an early branch names the fix for that node

Clause-②: no
Metadata-protocol: none

Who sees it: a flow author whose triggered flow is registered but not armed (`unboundCause: suspending_subflow_on_branch`) because a branch that calls a child flow which can suspend is taken before later edges.

- The reason's last sentence used to always suggest routing the branches through a `decision`. It now ends the way the flow parse's own sequential refusal does: on an inclusive `decision` it says to delete `mode: 'inclusive'`; on a first-match `decision` it says to mark the otherwise-branch `isDefault: true`; on any other node it still says to route the branches through a `decision`.
