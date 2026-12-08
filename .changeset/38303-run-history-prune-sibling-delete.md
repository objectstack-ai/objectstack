---
'@objectstack/service-automation': patch
---

fix(automation): the run-history overflow prune no longer warns "Record run_… not found in sys_automation_run" after a bulk import

Clause-②: no
Metadata-protocol: none

Who sees it: an operator or developer reading the server log while a record-triggered flow runs for many records at once (a bulk import).

- Terminal runs of one flow that finish together each pruned the same overflow list of the flow's run history, so a row one prune deleted was deleted again by the next, which logged `run-history overflow prune failed for 'FLOW': Record run_… not found in sys_automation_run` once per run. A row a sibling prune already removed is now skipped, and the rest of that prune's overflow is still deleted. Any other delete failure is still logged as before.
