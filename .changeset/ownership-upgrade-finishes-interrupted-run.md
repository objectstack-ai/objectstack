---
'@objectstack/cli': patch
---

fix(cli): a re-run of the ownership upgrade finishes what an interrupted run began

Clause-②: no
Metadata-protocol: none

`os migrate organization-ownership --apply` settles the stored copies of declared webhooks and sharing rules. Stopped at any write, the settlement is finished by the next run, which ends where an uninterrupted run ends.

It also looks at a database whose upgrade is already recorded as complete. A settled copy whose declaration has no switch row gets one that switches the declaration off, where the database proves what the copy is: the row names no creating user, it stands on the declaration's object, and the audit log holds it as the package's copy under that name and no later change of its name or its provenance. A row a package's seeder wrote that still stands under a declared name is settled as on a first run.

One case is concluded, not proven: a run of an earlier release stopped in one of these two steps, and the row is what that run would have left. The declaration is switched off there too, and the line says that this was concluded from the stopped run. To keep both, switch the declaration on at the address the line prints, before or after the run.

Everywhere else nothing is changed. The plan and the apply report name both rows and say what can be done. Finishing a copy never overwrites a switch row that already exists, and none of this stops an upgrade.

When what the deployment declares cannot all be read, the plan and the apply say that this part was not checked, and the next apply checks it again. A sharing rule whose declaration could not be read on the first pass is then reported, not decided, unless the audit log proves what it is.

A webhook name that two packages declare has one switch per package. The package an edited copy names does not choose between them. If its definition names one of them, a copy that is switched off, or is kept as the administrator's own, switches off each holder that has no switch row of its own. If such a copy is switched on, no switch is written. The report names every holder and the address of its switch. A disabled package counts as a holder.

An edited copy of a declared webhook is replaced by the declaration and its switch only when the copy reads as the declaration that is served now, apart from the switch and from a label or description the package has reworded since. Any other edited copy becomes the administrator's own webhook, and so does every edited copy of a declaration that carries a secret or headers.

A stored copy of a declared sharing rule that was switched off, and not edited otherwise, hands that switch to the declaration. Where the copies of several organizations differ, or a copy is on and the rule is declared inactive, no switch is written and the report says so.
