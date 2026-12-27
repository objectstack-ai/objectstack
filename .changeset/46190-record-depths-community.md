---
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-security': patch
'@objectstack/cli': patch
---

feat(plugin-sharing)!: the record depths `unit`, `unit_and_below` and `own_and_reports` apply on every deployment

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches the resolver or `os migrate record-depth`; the skills that name the edition of the depths change with the `requires` check of `defineStack`

<!-- adr-0087: not-required (no-migration-prescription) no metadata changes shape; a refused manager link is corrected on the user record -->

**People may see and change more records after this upgrade.** A permission set can give a person the records of their business unit (`unit`), of their unit and the ones below it (`unit_and_below`), or of everyone below them on the manager chain (`own_and_reports`). Until now these depths applied only with a hierarchy resolver from a separate package; without one, a set that declared them kept each person to their own records. The resolver is now part of `@objectstack/plugin-sharing`. A set that declares a depth begins to give it, for reading (`readScope`) and for editing and deleting (`writeScope`).

**Before you upgrade**, run `os migrate record-depth` of this release against the deployment's database. It lists each person whose reach changes and what they gain. To keep a permission set to a person's own records, set its depth on the object to `own` first.

- A deployment that uses none of the three depths sees no change in who reads or edits records. One where nobody belongs to a business unit and nobody has a manager does not either.
- The first start after the upgrade names, in one log line, the permission sets and objects the depths begin to apply on. A new database, and a deployment with its own resolver, do not get it.
- A stack that grants one of the three depths still declares `requires: ['hierarchy-security']`. Where this release also lists the entry that says a permission set can use the depths without declaring a capability, declare nothing.
- **A resolver your distribution registers itself still wins**, whenever its plugin registers `hierarchy-scope-resolver`. The platform enters its own in the service registry only when the name is free.
- `os migrate record-depth` now takes the version before the upgrade as one without a resolver. If a resolver was running, add `--resolver-before` to get the comparison it made until now. `--json` says which one was used in `before`.

**BREAKING** for seed data and code that writes `sys_user.manager_id` directly, in a deployment with several organizations: the rule that a user and their manager share an organization, which the administrator's endpoint, the user imports and SCIM already apply, now holds for every write of the column. A link between two people who each belong to an organization and share none is refused with 400 `INVALID_REFERENCE`, reason `cross-organization-manager`. Fix: choose a manager who is a member of one of the user's organizations, or add the manager to it. A person without a membership is not judged, as before. Links that are there already stay as they are, give nobody a record across organizations, and are named in the log at each start.

A private object with one of these depths and no `organization_id` is named in the log at start; with `OS_SECURITY_STRICT_TENANT_GATE=1` the server does not start until it is corrected.
