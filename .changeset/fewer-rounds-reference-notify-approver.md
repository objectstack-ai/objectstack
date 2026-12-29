---
'@objectstack/objectql': patch
'@objectstack/service-messaging': patch
'@objectstack/plugin-approvals': patch
---

perf(objectql,service-messaging,plugin-approvals): saving a reference, notifying people and an approver's reads cost fewer database round trips

Clause-②: no
Metadata-protocol: none

- A lookup to a record the caller can read in their own organization is checked with one read instead of two. Every other case keeps its second look.
- A notification asks for its preferences in one read, and stores each new delivery without looking for it first. Where the delivery is there after all, its row is kept as before.
- Inside one web request, the records an approver may read through pending approvals are asked for once instead of once per object.
