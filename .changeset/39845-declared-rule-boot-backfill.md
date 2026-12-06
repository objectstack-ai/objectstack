---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): the boot backfill reconciles a declared sharing rule in one paged pass across all organizations, and one organization's failure no longer leaves the organizations after it without grants

Clause-②: no
Metadata-protocol: none

Who sees it: any deployment under a walled tenancy posture (`isolated`, `group`) that composes the sharing service and holds many organizations. The platform's own `sys_task_assignee` rule is such a declared rule, so every kernel that composes the sharing service is affected.

- **Before:** on every boot, before the server listened, a declared rule was reconciled once per organization: at least two queries per organization, even when nothing had changed. On SQLite with 10,000 organizations and two assigned tasks each, the backfill took about 37 s on every warm boot. And the reconcile stopped at the first organization whose grant write failed, so every organization after it in the walk went without its grants, on every boot, while the boot log still said `boot rule backfill done`.
- **Now:** the backfill reads the rule's matching records and its existing grants in keyset pages of 1,000 rows across all organizations, and attributes each record to the organization in its tenant column. The number of queries grows with pages of rows, not with organizations. The same setup takes about 0.3 s on a warm boot. Each grant is still written in its own organization, and the pass still runs on every boot before the server listens. If one organization fails, every other organization is still reconciled. The log has one warning that names the failed organizations, and the backfill still reports the rule as failed.
- The pass reads every page, so nothing is capped. The per-organization pass read at most 5,000 matching records per organization.
- The backfill log line now reports `rules` as the number of distinct rules and `projections` as the number of organization projections. `rules` used to count projections.
