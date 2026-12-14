---
'@objectstack/plugin-security': patch
---

fix(plugin-security): the org-admin grant boot backfill reconciles every membership row, not the first 5,000

Clause-②: no
Metadata-protocol: none

On `kernel:ready`, the backfill that gives owners and admins their organization-administrator grant read one unordered window of 5,000 `sys_member` rows, and one window of the same size of each grant variant. On a deployment with more rows than that, owners and admins outside the window got no grant at boot, and grants outside it were never checked for an orphan; the closing log line still reported the pass as complete.

Both reads now walk every row in pages ordered by `id`, yield to the event loop between pages, and stop with an error when a page hands back a row the walk has already read (a driver that ignores the bound), instead of looping. The order and the bound are left to the database, in its own collation. The per-pair reconcile is asked only about pairs whose grant can change (an owner or admin without the grant, a grant holder with no owner or admin membership, a holder of the superseded variant), so the boot no longer spends per-pair reads on pairs that are already right.

`backfillOrgAdminGrants`'s `limit` option is now the size of each page (default 1,000); every row is read whatever it is. The summary keeps its shape. Rows written through the ObjectQL middleware were already reconciled when written, so this changes the outcome only for rows that reached `sys_member` some other way.
