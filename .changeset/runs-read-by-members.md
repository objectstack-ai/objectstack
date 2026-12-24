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

- **The list** serves the runs of the caller's organizations and those that name no organization. They fill the page, and `hasMore` speaks of them.
- **One run** of another organization answers `404 RUN_NOT_FOUND`, as an unknown run id does.
- **The run's row** on the generic data door keeps the same line: `/data/sys_automation_run`, one row, a query, a record page, a related list, an export, a search and an analytics count.
- A run that names no organization is served to a member of any organization, and to no one who is a member of none.

Not asked for a membership: a platform administrator, and a system caller. In-process reads of the run history (`listRuns`, `listRunsPage`, `getRun`) are unchanged; a data engine read of `sys_automation_run` that carries a person's context follows the rule.

What to do: a person, or a monitoring identity, that is to read an organization's runs needs a membership there beside the grant. Add them with an invitation, or `POST /api/v1/auth/organization/add-member`.

An automation service of your own (`IAutomationService`): declare the new optional member `runReadsWithin(organizations)`, which returns `listRunsPage` and `getRun` for a member of exactly those organizations. With a service that omits it, the two reads serve the system and a platform administrator alone: the list answers `501 NOT_IMPLEMENTED`, a run `404`. A `SuspendedRunStore` of your own needs no change; it may implement the new optional `listPausedWithin`, and take `listHistory`'s new optional third argument, to narrow in its own query.

`@objectstack/core` exports `organizationsAdmit`, the shared membership check for a service that is handed the organizations alone.
