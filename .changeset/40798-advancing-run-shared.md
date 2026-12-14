---
'@objectstack/service-automation': patch
---

fix(service-automation): a run one process is resuming reads as running in every process of a multi-node deployment

Clause-②: no
Metadata-protocol: none — no key, value, status or metadata type changes.

While a process resumes a parked run, `getRun` in that process has reported it `running`. Another process of the same deployment read only the stored rows, which hold no pause and no newer row during the resume, so it read the run as gone; the approvals reconciler could then end a document's hold between two approval steps early. Where the cluster driver's state is shared by every process (any driver but `memory`), the resuming process now also keeps a mark for the run in the cluster key-value store, with a 30-second time-to-live renewed every ten seconds, and withdraws it when the run parks again or ends. `getRun` in another process answers `running` while the mark is live, unless the run's terminal row is already stored. A process that dies mid-resume stops renewing, and its mark lapses on its own; nothing is written to the run row. With the `memory` driver or no cluster service, nothing changes.
