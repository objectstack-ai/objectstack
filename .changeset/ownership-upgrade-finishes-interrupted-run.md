---
'@objectstack/cli': patch
---

fix(cli): a re-run of the ownership upgrade finishes what an interrupted run began

Clause-②: no
Metadata-protocol: none

`os migrate organization-ownership --apply` settles the stored copies of declared webhooks and sharing rules. Stopped at any write, the settlement is finished by the next run, which ends where an uninterrupted run ends.

It also looks at a database whose upgrade is already recorded as complete. A settled copy whose declaration has no switch row gets one that switches the declaration off, where the database proves what the copy is. A row a package's seeder wrote that still stands under a declared name is settled as on a first run.

Where only the row's name points to a declaration, nothing is changed. The plan and the apply report name both rows and say what can be done. A switch row that already exists is never overwritten, and none of this stops an upgrade.

When what the deployment declares cannot all be read, the plan and the apply say that this part was not checked, and the next apply checks it again. A sharing rule whose declaration could not be read on the first pass is then reported, not decided, unless its own row or the audit log proves what it is.

A webhook name that two packages declare has one switch per package: settling one package's copy writes that package's switch, and leaves the other's as it is.
