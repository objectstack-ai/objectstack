---
'@objectstack/cloud-connection': patch
'@objectstack/metadata-protocol': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(packages): an upgrade after a sample data purge no longer says that samples were deleted

Clause-②: yes (widening)
Metadata-protocol: none

- After "Purge sample data", an upgrade or reinstall loads no sample record. The Console said these records were "already here, or were deleted after an earlier load", also for samples that are new in the version and never existed. It now says that they were not loaded because the sample data was removed, and that loading the sample data again brings them. The install log says the same.
- The install answer counts these rows in `seeded.objects[].heldBack`. They were counted in `withdrawn`, which now counts only rows that a person deleted after an earlier load.
- Where the Console says how many records it cannot tell from sample data, it now also says when the audit log could not be read.
- `SeedLoaderService` has a new method, `isHeldBackResult(result)`: whether a purge of the package's sample data held back the rows of that result.
