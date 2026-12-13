---
'@objectstack/skills': patch
---

docs(skills): objectstack-ui teaches the rest of the selection bar

Clause-②: no
Metadata-protocol: none

The actions rule now says three things about the selection bar that were visible or refused at authoring time but not taught: with the object's `actionLayout.selection` set, a view's `bulkActionDefs` and the built-in Delete go to the bar's menu too; on a list page the bar draws `selection` actions from two ticked rows (one ticked row offers that record's own actions); and `execution: 'aggregate'` on an action placed at `selection` is refused (`action-dispatch-contract-mismatch`). The `bulkActionDefs` sentence names the action it runs.

Nothing an author can write changes.
