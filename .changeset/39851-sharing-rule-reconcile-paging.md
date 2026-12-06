---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a sharing rule that matches more than 5,000 records in one organization keeps every grant it owes

Clause-②: no
Metadata-protocol: none

Who sees it: the people a sharing rule names, when the rule matches more than 5,000 records in one organization.

- **Before:** a rule's whole-rule pass (evaluating the rule, the re-grant after a bulk write, a recipient's membership change) read at most 5,000 matching records. The grants on the rest were revoked, or never written, and nothing said so. A criteria read that failed was taken as "matches nothing" and revoked every grant of the rule.
- **Now:** the pass reads every matching record, in pages, with the same paged read the declared-rule backfill uses. A read that fails on any page ends the pass with that error: nothing is revoked, every grant stays as it was, and the failure is logged with the rule's name. The evaluate endpoint answers the error, and the next successful pass reconciles the rule.
- The paged read continues until a page comes back empty. A page that an `afterFind` hook shortened is no longer read as the last one.
- The grant read and purge page through every grant, so a rule with many grants is reconciled in full.
