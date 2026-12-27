---
'@objectstack/cloud-connection': patch
---

feat(cloud-connection): `deleteSampleRows`, the sample-data purge for a host that already holds the rows' ids

Clause-②: yes (widening)
Metadata-protocol: none

`deleteSampleRows({ engine, rows, warn })` deletes a package's sample rows through the data engine and never deletes a record outside them, except rows the platform writes itself, such as logs. A sample row stays when deleting it would delete such a record, or when a record that stays requires it. It answers `{ deleted, skipped, errors, kept? }`, the counts `POST …/install-local/:manifestId/purge-sample-data` answers. That route now runs through it, so the two cannot differ. Pass every sample row of the package, parents first: a row left out counts as somebody's record. The types `DeleteSampleRowsInput`, `RowRef`, `SeedRowGuardEngine`, `SamplePurgeOutcome` and `KeptSampleRows` are exported with it.

Two answers of the install-local purge change with this. A sample row that disappears while the purge runs is counted in `skipped`, where it was counted in `errors`. And sample rows of an object registered under a prefixed name (`crm__account`) are recognised under its short name too, where they were read as added records and kept.
