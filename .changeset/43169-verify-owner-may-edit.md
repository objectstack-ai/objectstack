---
'@objectstack/verify': patch
'@objectstack/cli': patch
---

fix(verify): `os verify --parent-write-reach` judges the owner's edit of a detail that declares `ownerMayEdit` by read on its master

Clause-②: no
Metadata-protocol: none

On a `controlled_by_parent` detail that declares `sharing.controlledByParent.ownerMayEdit: true`, the owner of a record may edit it with read access to the master (ADR-0055 §3 as amended). `os verify --parent-write-reach` expected edit on the master for every write, so it reported that correct edit as `CONTRADICTED` and exited 1.

- **The owner's edit is judged by read on the master.** Every other write of such a detail is judged as before, by edit on the master: an edit of a record another principal owns, every delete, and every create.
- **The owner's edit is probed under a master the owner cannot read**, and is expected to be refused. An app with such a detail runs the `master-unreadable` verifier persona, as one that declares `writeRequiresMasterRead` does.
- **A detail below such a master still needs edit up the chain.** The owner of the master may edit it on read, and a write on the detail may not rely on that, so the edit of the master's own master is measured too.
- **The report says which rule applied.** The object's line carries `[ownerMayEdit: the owner's edit judged by read on the master, every other write by edit]`, and the case and the object result carry `ownerMayEdit: true`.
- **The `--parent-write-reach` help text names the key** beside `writeRequiresMasterRead`.

On an object that carries no `owner_id` column the key names nobody, and every write is judged by edit. An app that declares the key nowhere gets the same personas, probes and verdicts as before.
