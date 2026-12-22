---
'@objectstack/verify': patch
'@objectstack/cli': patch
---

fix(verify): `os verify --parent-write-reach` judges a detail that declares `writeRequiresMasterRead` by read on its master

Clause-②: yes (widening)
Metadata-protocol: none

A `controlled_by_parent` detail that declares `sharing.controlledByParent.writeRequiresMasterRead: true` may be written by anyone who can read its master, under the detail's own permissions (ADR-0055 §3 as amended). `os verify --parent-write-reach` expected edit on the master for every detail, so it reported the correct writes of such a detail as `CONTRADICTED` and exited 1.

- **The expected answer follows the declaration.** For a detail with the key, the second half of the comparison is whether the persona can read the master, measured by its own read of the master record. A detail without the key is judged as before, by an empty update of the master.
- **An unreadable master is probed for such a detail.** Its edit, delete and create are expected to be refused, and one that is admitted is reported `contradicted`. An app with such a detail runs one more verifier persona, `master-unreadable`, which is granted nothing on the root master and writes those details only.
- **The report says which rule applied.** The object's line carries `[writeRequiresMasterRead: judged by read on the master, not edit]`, and the case and the object result carry `writeRequiresMasterRead: true`.

An app that declares the key nowhere gets the same personas, probes and verdicts as before.
