---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): an approval step in a child run opens no request once its parent or root run has ended

Clause-②: yes (widening)
Metadata-protocol: none

The widening: the exported `ApprovalAutomationSurface` gains an optional member, `hasSuspendedRun?: ApprovalResumeSurface['hasSuspendedRun']`, the pause read the approval step makes for a run above its own (a host that passes an engine without it judges such a run by its log alone, as described below).

An approval step already refused to open a request on its own run once that run had ended while another branch of it went on. A step inside a child run (a `subflow` body or a `map` item) read only the child's run, which is live. So when a parent fanned out and one branch failed and ended the parent, a child run on another branch still reached its approval step after that: it opened a request and notified the step's approver, for a run tree nothing will resume. The engine then cancelled the child and the request was closed `recalled`, but the approver had already been asked.

The step now also reads its run's parent and its root run. Where one of them has already ended (completed, failed, cancelled, timed out, refused or missed) and either logged a step after that end or holds no pause a decision could resume, the step refuses as it does on its own ended run: no request, no notice, nothing left pending; the step is logged as failed with a sentence naming the run that ended; that run keeps the status and error it ended with. Where an earlier step of the approval was already decided, the record ends `recalled` as on the step's own ended run, and the put-back names the run that ended.

A parent or root that is still running, being resumed, or parked on the child opens the step as before. So does one whose log reads an end while it still holds its pause (a restored strand that parked again on this child, read on another replica or after a restart), and one whose pause cannot be asked (an engine without `hasSuspendedRun`, or a read that throws). A run between the parent and the root, in a tree three or more levels deep, is not read.
