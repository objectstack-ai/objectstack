---
'@objectstack/objectql': patch
---

fix(objectql): the package upgrade plan counts the rows of a seed dataset whose `externalId` is a reference field

Clause-②: no
Metadata-protocol: none

For a seed dataset matched on a `lookup`, `master_detail`, `user` or `tree` field, alone or in a composite `externalId`, the upgrade plan compared the name the seed authors with the id the row stores, found no row, and reported that no row a customer edited would be overwritten. The upgrade then overwrote it. The plan now resolves the reference the way the seed load does, so `os package install --dry-run` counts and names those rows. A target object that cannot be read leaves the counts unread instead of zero.
