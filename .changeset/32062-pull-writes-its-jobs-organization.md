---
'@objectstack/service-automation': minor
'@objectstack/spec': patch
---

feat(service-automation)!: a pull writes rows of its job's organization only

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no published skill teaches a mapping's sources; `content/docs/automation/jobs.mdx` carries the rule and is updated here

**BREAKING** The job's organization is the one a pull writes into (ADR-0153 D8). Under the `isolated` tenancy posture, where a mapping gives another organization, that row is refused and listed: its row code is `ORGANIZATION_MISMATCH`, the other rows are written, and the run ends `degraded`. A row that gives the job's own organization, or none, is written. In such a deployment a pull names its organization: one that names none is refused (`400 VALIDATION_ERROR`, reason `job_organization_missing`). `single` has no such rule.

Fix: declare one job for each organization, each reading its own rows, and remove the `fieldMapping` entry that writes the organization column. Code that calls `pullConnectorSource` itself passes the organization's id as `tenantId` of the context.

<!-- adr-0087: registered pull-writes-its-jobs-organization-only -->
