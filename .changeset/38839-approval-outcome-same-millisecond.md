---
'@objectstack/plugin-approvals': patch
'@objectstack/spec': patch
---

fix(approvals): a next step opened in the same millisecond as the decision counts as later

Clause-②: no
Metadata-protocol: none

`flow_route.outcome` reads where a decided request's approval went from the requests its run opened after the decision. A request opened in the same millisecond as the decision's `completed_at` used to be dropped, so once the run ended the decided request read "the approval ended here" although a later step had opened. A tie with the decision time now counts as later. A sibling opened while the request was pending cannot tie, because it was opened before the decision. A row that records no decision time is still read from its opening, where a tie can be a sibling, so that reading stays strict. Only a decide, resume and open inside one millisecond reaches this, which in practice means the in-memory driver.

The `outcome.ended` contract text and the approvals guide now name every kind of run that records no body checksum after a failed resume: a run that failed after its own resume, an ancestor whose pause a stranded descendant's failure consumed, and a run whose pause was too large to keep. Each of these was already answered `false`, and the answer does not change.
