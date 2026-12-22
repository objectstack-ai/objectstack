---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): an approval link is spent only by a decision

Clause-②: yes (widening)
Metadata-protocol: none

An approve link on a step with a `required` decision output answered `500 Internal Server Error`. The request stayed pending, and the link then said "Already used".

- That link now answers a "More information needed" page, when it is opened and when its button is pressed. Nothing is recorded and the link stays valid. The approver fills the outputs in from the Approvals Inbox.
- Any other refused decision answers a "Not recorded" page instead of a 500. When a decision fails for any reason and the request still waits on that approver, the link can be used again.
- Two clicks at the same moment record one decision. The other click is told "Already used".
