---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): the boot sweep of rule grants whose rule is gone reads every rule and every rule grant

Clause-②: no
Metadata-protocol: none

Who sees it: the people sharing rules name, in a deployment with more than 100,000 sharing rules or more than 100,000 rule grants.

- **Before:** the sweep that runs at every boot and revokes the grants of deleted sharing rules read at most 100,000 rules and at most 100,000 rule grants. With more rules than that, the grants of live rules past the limit were revoked as if their rule were gone, and nothing said so. With more grants than that, a grant whose rule was gone and that sat past the limit was never revoked and kept giving access, on every boot.
- **Now:** the sweep reads every rule and every rule grant, in pages, with the same paged read the rule reconcile uses. It revokes only once every page is read: a read that fails on any page ends the sweep with that error before anything is revoked, every grant stays as it was, the boot logs the failure, and the next boot sweeps again.
