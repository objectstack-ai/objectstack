---
'@objectstack/cli': patch
---

fix(cli): a re-run of the ownership upgrade finishes what an interrupted run began

Clause-②: no
Metadata-protocol: none

`os migrate organization-ownership --apply` turns an administrator's edited copy of a declared webhook or sharing rule into a rule or webhook of its own, and switches the declared one off. A run that stops at any write of those two steps is now finished by the next run, and ends where an uninterrupted run ends.

It also looks at a database whose upgrade an earlier release already recorded as complete. Where the database proves that a row was made of such a copy and the declared one has no switch row, the run writes the switch as off, removes the grants made under the declared sharing rule, and says so.

Where only the row's name points to it, nothing is changed: the plan and the apply report name both rows and give the two ways out, to switch the declared one off or to record it as on. A switch row that already exists is never overwritten, and none of this stops an upgrade. When the plan cannot read what the deployment declares, it says that this part was not checked.
