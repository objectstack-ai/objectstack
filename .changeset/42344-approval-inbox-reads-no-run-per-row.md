---
'@objectstack/plugin-approvals': patch
---

perf(approvals): an approver's inbox no longer reads one flow run per row to learn which flow a request belongs to

Clause-②: no
Metadata-protocol: none

An inbox page answers `viewer.can_send_back` for every request the caller can decide. For a request whose flow was authored in the deployment (it names no package), the service read that request's paused run from the run store just to learn which flow the request belongs to, so a page of 50 such requests cost 50 extra reads.

When only one flow has the name and no package ships it, the run cannot change the answer, so it is no longer read. This covers every such lookup of a request's flow, including the single-request page and the send-back door. The run is still read where it does decide: two packages ship a flow of that name, one package ships it, or the plain name is refused. No answer changes. Which version of that flow a waiting request is judged on is a separate read of the run, and the inbox makes it for every request the caller can decide.
