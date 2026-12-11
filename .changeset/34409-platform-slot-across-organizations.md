---
'@objectstack/plugin-approvals': patch
---

feat(plugin-approvals): a platform administrator finds, opens and decides the platform administrators' requests of every organization

Clause-②: yes (widening)
Metadata-protocol: none

A request whose step routes to the platform administrators (`{ type: 'platform_admin' }`) lives in the organization of the record under review, which a platform administrator is usually not a member of. The approvals door now serves those requests to a caller in platform-administrator standing whichever organization the caller is working in: in the list and the count (`GET /api/v1/approvals/requests`), on the request by id with its timeline and attachments, and in a decision's answer. Requests already acted on under that slot (decided, or commented on as the slot) stay in sight too, each row names its organization, and a search term (`q`) finds them by the text the row shows, as it finds the caller's own organization's requests. Before, such a request was missing from the list, answered as missing by id, and a decision by id was recorded and then answered `500 READ_BACK_FAILED` without continuing the run; the decision is now answered and the run resumes. The steps after it act as the deciding administrator, who holds no permissions in the request's organization: a flow that declares `runAs: 'system'` completes, and under the default `runAs: 'user'` a step that changes that organization's records is refused, answered `500 RESUME_FAILED` with the decision kept and the run stranded and repairable, as for any approver who lacks the permission.

The `approverId` filter also reads the caller's own user id as every identity the caller acts under: the email on their account, the positions they hold, and the platform administrators' slot when they have that standing. `approverId=<your user id>` alone lists everything waiting on you; other values match as before.

Nothing else crosses organizations: other requests, the record itself, the generic data door and MCP (`GET /api/v1/data/sys_approval_request`, `query_records`), and the administrators' override are unchanged.
