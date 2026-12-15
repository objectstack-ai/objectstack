---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(console): the record page says when an approval went to the administrators because its step named no one

Clause-②: yes (widening)
Metadata-protocol: none

When an approval step's approvers name no one (a position nobody holds, for one), the request goes to the organization's administrators and the server marks it `admin_rescue: true`. The record page now reads that mark. The approvals panel shows a notice where it says who the request waits on: the step's approvers could not be found, so the request went to the administrators, and the activity below says why. A reader who may hand the request on (an administrator on the request, or one who may override it) also reads what to do: give the step its approvers so later requests reach them, and hand this one to the right person with Reassign. The record header's approval tag reads "In approval · Sales Manager Review · passed to administrators" for the submitter and every other reader, and "Awaiting your approval · approvers not found" for the administrator who acts on it. Before, both read as an ordinary pending approval. A request without the mark, or a server that does not send it, shows as before.

`@object-ui/i18n` gains five keys in all eleven packs: `detail.approvalAdminRescue`, `detail.approvalAdminRescueStep` (with a `{{step}}` placeholder), `detail.approvalAdminRescueYours`, `approvalsInbox.adminRescueNotice` and `approvalsInbox.adminRescueHint`. No prop or metadata changed. Nothing to migrate.
