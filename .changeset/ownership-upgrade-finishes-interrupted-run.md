---
'@objectstack/cli': patch
---

fix(cli): a re-run of the ownership upgrade finishes what an interrupted run began

Clause-②: no
Metadata-protocol: none

`os migrate organization-ownership --apply` settles the stored copies of declared webhooks and sharing rules. Stopped at any write, the settlement is finished by the next run, which ends where an uninterrupted run ends.

It also looks at a database whose upgrade is already recorded as complete: a settled copy whose declaration has no switch row gets one, where the database proves what the copy is.

Where only the row's name points to it, nothing is changed: the plan and the apply report name both rows and give the two ways out, to switch the declared one off or to record it as on. A switch row that already exists is never overwritten, and none of this stops an upgrade. When what the deployment declares cannot all be read, the plan and the apply say that this part was not checked, and the next apply checks it again.
