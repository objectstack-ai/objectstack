---
'@objectstack/service-automation': patch
'@objectstack/plugin-approvals': patch
---

fix(approvals): a request whose run is waiting shows every step of its route from the flow body that run is on

Clause-②: yes (widening)
Metadata-protocol: none

An approval run keeps the flow body it started on when a changed flow is published while it waits. A request of that run now shows its whole route (`flow_route` and `flow_steps`) from that body. Before, the steps the run had already reached carried the run's own names, while the steps still ahead carried the names, the order and the end of the newly published flow.

- **The order of names is unchanged.** A label in the reader's language pack still comes first, then the label a request of the run stored, then the flow's own.
- **When the body cannot be read** the steps are drawn from the published flow, as before, and the request still opens. A run that has finished is drawn as before too, and whether an approval has "ended" is decided as before.
- **The read behind it.** The exported `AutomationEngine` gains `suspendedRunFlow(runId)`, the widening half of this change: the flow body a waiting run resumes on, or `undefined` when no run waits under that id or it can never resume. It changes nothing, and it throws when the run store or the metadata history cannot be read. For the steps and the route, only the single-request read asks it; lists do not.
