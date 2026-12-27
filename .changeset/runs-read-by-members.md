---
'@objectstack/core': patch
'@objectstack/spec': patch
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
---

fix(automation)!: who reads a flow's runs is a member of their organization

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill states who reads a flow's runs; `content/docs/automation/flows.mdx` carries the rule and is updated here

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export is removed or reshaped, and no stored row is rewritten; what narrows is who the two run reads serve, a standing an administrator gives with a membership -->

**BREAKING** Who reads a flow's runs is a member of their organization (ADR-0093 D8.1), under every tenancy posture. It holds for `GET /automation/:name/runs` and `GET /automation/:name/runs/:runId`, bare and under a namespace's address, after the read grant on `sys_automation_run`, which is asked first as before.

- **The list** serves the runs the caller may read and no others. They fill the page, and `hasMore` speaks of them.
- **One run** the caller may not read answers `404 RUN_NOT_FOUND`, as an unknown run id does.
- **The run's row** on the generic data door keeps the same line: `/data/sys_automation_run`, one row, a query, a record page, a related list, an export, a search and an analytics count.
- **The grant and the run speak of one organization.** Under the `isolated` posture a person is served the runs of the organization they are active in, the same runs the object read serves them; a run that names no organization is served to a platform administrator alone. `GET .../runs/:runId/screen` and `POST .../runs/:runId/resume` follow it where the caller is admitted by the read grant. The user who started the run needs the membership alone.
- Under `single`, membership decides: a member of two organizations reads the runs of both, and a run that names no organization is served to a member of any, and to no one who is a member of none.

Not asked for a membership: a platform administrator, and a system caller. In-process reads of the run history (`listRuns`, `listRunsPage`, `getRun`) are unchanged; a data engine read of `sys_automation_run` that carries a person's context follows the rule.

What to do: a person, or a monitoring identity, that is to read an organization's runs needs a membership there beside the grant and, under `isolated`, to be active in it. Add them with an invitation, or `POST /api/v1/auth/organization/add-member`.

An automation service of your own (`IAutomationService`): declare the new optional member `runReadsWithin(organizations)`, which returns `listRunsPage` and `getRun` for a reader served exactly those organizations; a `null` in the list stands for the runs that name none. With a service that omits it, the two reads serve the system and a platform administrator alone: the list answers `501 NOT_IMPLEMENTED`, a run `404`. A `SuspendedRunStore` of your own needs no change; it may implement the new optional `listPausedWithin`, and take `listHistory`'s new optional third argument, to narrow in its own query.

`@objectstack/core` exports `servedOrganizations`, whose records a door that asks a caller's grant serves them, with `servesOrganization` and `servedOrganizationsWhere` to ask it of a record and of a query.
