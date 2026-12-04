---
'@objectstack/service-automation': patch
---

fix(service-automation): a run of a flow saved into a package records the checksum its version history row is keyed by

Clause-②: no
Metadata-protocol: none

Who sees it: anyone running a flow that is saved into a package (Studio, `PUT /meta/flow/:name` with a package, a package install).

- **A waiting run of a package-bound flow now records its version's real checksum.** The run used to hash the flow body as the server serves it, which carries the package stamp (`_packageId`) the stored body does not. Its `flow_checksum` then named no version in the flow's history, so after a restart or a new save the run could not find the version it started on and resumed on the current one, or not at all.
- **The checksum drops only the read-time provenance stamps** (`_packageId`, `_packageVersion`, `_provenance`), the three the metadata save door never stores. A flow's lock (`_lock` and its family) is stored and stays part of the checksum. A flow with no package keeps exactly the checksum it had.
- Runs already parked with the old checksum are not migrated.
