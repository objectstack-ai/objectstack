---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): declared sharing rules are backfilled once per rule version, in the background after the server listens, and no longer on every boot before it

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value, stored row or public export changes; what narrows is when a declared rule's grants arrive after an upgrade, and the platform writes them itself with nothing for an upgrader to rewrite -->

Who sees it: any deployment that composes the sharing service and holds records a declared sharing rule applies to. The platform's own `sys_task_assignee` rule is such a rule, so every kernel that composes the sharing service is affected. Kernels with many organizations under a walled tenancy posture (`isolated`, `group`) gain the most.

- **Before:** on every boot, before the server listened, every declared rule was reconciled once per organization, with at least two queries per organization even when nothing had changed. On SQLite with 10,000 organizations and two assigned tasks each, the warm boot spent about 37 s in it, and the first boot about 60 s. The reconcile also stopped at the first organization whose grant write failed. Every organization after it went without its grants, on every boot, while the boot log still said `boot rule backfill done`.
- **Now:** the boot does not reconcile declared rules. Once the server listens, a background pass reconciles each declared rule whose version it has not completed yet. The version is a hash of the rule's object, criteria, recipient, access level and active flag. The pass runs across all organizations in keyset pages of 1,000 rows, so its query count grows with rows, not organizations. Each grant is still written in its own organization. When the pass completes for a rule, it records the version in the new `sys_sharing_rule_backfill` object, and later boots run nothing for that rule. If one organization fails, every other organization is still reconciled. One warning names the failed organizations, the version is not recorded, and the next boot runs the pass again.
- **Upgrade note:** on the first boot after upgrading to this release, and on the first boot after a release that adds or changes a declared rule, the rule's grants arrive shortly after the server starts serving, not before. Until the pass reaches a record, the assignee the rule names cannot read that record yet. Nobody gains access early. On SQLite with 10,000 organizations, the server listened after about 0.9 s and the background pass wrote 20,000 grants in about 25 s. If a changed rule now grants less, the old grants stay until the pass revokes them.
- Declared rules are no longer re-checked on every boot. Records written while the server runs are reconciled by the write hooks, as before, and an organization created after boot is served by the same hooks. Rules stored in `sys_sharing_rule` are still reconciled on every boot, as before.
- `sys_sharing_rule_backfill` is engine state: one row per declared rule, no organization column, not exposed through the API. Schema sync creates it, and no migration step is needed.
- The boot backfill log line now counts distinct rules in `rules`, and `projections` counts organization projections. The background pass logs `SharingServicePlugin: declared rule backfill done` with its duration and grant counts.
