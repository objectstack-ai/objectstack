---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): no name of a flow run reaches a prototype in the names an approver expression reads

Clause-②: no
Metadata-protocol: none

An approval step nests the run's dotted variable names (`get_rec.record`) for its `expression` approvers, which read them as `vars.*`. It now does so by the rule a flow's conditions already follow: the objects it creates have no prototype, and a name with a `__proto__` part binds nothing in `vars`. Every other name reads as before, and the run keeps its own variables unchanged.
