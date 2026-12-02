---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): an approval step opens no request on a run that has already ended

Clause-②: no
Metadata-protocol: none

When a flow's node fans out to branches that run together and one branch fails, the run ends while the other branches keep going. A branch that reached an approval step after that still opened a request there: the step's approver was notified and asked to decide for a run that can never resume, and the record was held `pending` until the dead-run sweep recalled the request (every 5 minutes by default, and never on a host with no job service).

The approval step now reads its run's status before it opens a request. Where the run has already ended (completed, failed, cancelled, timed out, refused or missed), it opens no request, sends no notice and leaves nothing pending. The step is logged as failed with a sentence naming the run and how it ended; the run keeps the status and error it ended with. The record's outcome is the one the approval plugin gives a fan-out where one branch fails: abandoned, never approved.

A run that is still running, or still being resumed onto the step, opens it as before, and so does a run whose status cannot be read: an unreadable run is not taken for an ended one, and the dead-run sweep still recalls a request a dead run left behind.
