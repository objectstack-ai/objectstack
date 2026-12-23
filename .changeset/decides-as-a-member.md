---
'@objectstack/core': patch
'@objectstack/spec': patch
'@objectstack/runtime': patch
'@objectstack/plugin-approvals': patch
'@objectstack/service-automation': patch
'@objectstack/service-messaging': patch
---

fix(approvals)!: who decides on a request is a member of its organization

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill states who may read, decide or continue; `content/docs/automation/approvals.mdx` and `content/docs/automation/flows.mdx` carry the rule and are updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed or reshaped, and no stored row is rewritten; what narrows is who the approval, run and inbox doors serve, a standing an administrator gives with a membership -->

**BREAKING** A person who reads or acts on an approval request, continues a paused screen run, or reads a notice of an organization has to be a current member of that organization (ADR-0093 D8.1), whichever organization is active and under every tenancy posture.

- **Approval requests**: the list, the count, the search, the read, the history, a decision's files, every verb (`approve`, `reject`, `revise`, `recall`, `reassign`, `comment`, `request-info`, `remind`), the page actions and the data door on `sys_approval_request` / `sys_approval_action` answer a person who is no member of the request's organization as for an id that does not exist. With no active organization, a member is served the requests of the organizations they belong to.
- **The action link in a message** decides only while the person it was sent to is a member; otherwise it answers `not_approver` and is not spent.
- **A new slate** is built from current members, for every approver kind, the out-of-office delegate, the reassignment target and the SLA escalation target. Anyone else is left out and named in a server log warning. A slate this leaves empty takes the node's `onEmptyApprovers` route. A slot opened before a membership ended stays: an administrator sees the request and reassigns it.
- **Resume and screen read** (`POST /automation/:name/runs/:runId/resume`, `GET .../screen`, MCP `resume_run`): the starter, or a `sys_automation_run` reader, is a member of the run's organization.
- **`GET /notifications`** lists and counts the notices of the caller's organizations, and those that name no organization.

Not asked for a membership: a platform administrator, a system caller, and a request or run that names no organization, which any member of some organization reaches. A deployment that keeps no `sys_member` rows at all leaves nobody off a slate; an organization without members, in one that does, has nobody to put on it. An external user has a membership (role `external`) and is a member here.

What to do: a person who is to decide in an organization needs a membership there. Add them with an invitation, or `POST /api/v1/auth/organization/add-member`.

`@objectstack/core` exports `memberOrganizationsOf`, `admitsOrganizationRecord` and `memberOrganizationsWhere`, the one check these doors share. `INotificationService.listInbox` takes an optional `organizations`; a caller that passes none is served every notice addressed to the person.
