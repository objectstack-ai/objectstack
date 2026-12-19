---
'@objectstack/spec': patch
'@objectstack/plugin-approvals': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

feat(approvals): a request from another organization names its organization in the inbox

Clause-②: yes (widening)
Metadata-protocol: none

A platform administrator's inbox lists the requests that other organizations route to the platform administrators. Each such row now names its organization. The approvals list and the request by id serve `organization_name` (the organization's name) on a row outside the reader's current organization, and never on a row of the reader's own organization. The console shows that name beside the time on the bell's Approvals tab and on Home's To-do card (on a phone, on its own line under the title), and beside the requester on the full-page inbox and in its detail header.

Before, such a row looked like any other, and nothing said that approving it acts in another organization. The console could not name the organization itself, because a platform administrator is usually not a member of it. `ApprovalRequestRow` gains the optional `organization_name`. No metadata changed. Nothing to migrate.
