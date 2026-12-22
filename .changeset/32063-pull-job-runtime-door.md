---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/cli': minor
---

feat(runtime): a pull job can be created, changed and deleted on a running system, and is scheduled as it is saved

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none owed — no skill states the rule; `content/docs/automation/jobs.mdx` is updated here

<!-- adr-0087: not-required (no-migration-prescription) nothing authorable is removed or renamed and no stored row is rewritten: a runtime write that was refused is accepted for one run form, and the answer gains an optional key -->

`PUT /api/v1/meta/job/<name>` takes a job whose only run form is `pull` (ADR-0153 D11). Every runtime write of a `job` was refused `403 NOT_CREATABLE` before, because nothing scheduled a stored one.

- **It runs without a restart.** The write is answered once the job service holds the schedule. An edit replaces it, a delete or `enabled: false` stops it, a restart schedules it again, and in a cluster every node follows. `sys_job` holds it as `runtime:<packageId>:<name>`, so it never replaces a packaged job of the same name.
- **The answer says what did not happen.** `projectionApplied` gains an optional `notice`: the job is stored and this deployment does not run it (packaged scheduled work is off, or there is no job or automation service), or its mapping is not there yet. A job that is stored and may not run answers `success: false` with the reason in `error`.
- **A job that runs code stays in its package.** A `body` or a `handler` answers `400 VALIDATION_ERROR` and stores nothing; beside a `pull`, the job schema's own `422` answers first.
- **Under the `group` and `isolated` tenancy postures** a job that declares no `organization` answers `422 VALIDATION_ERROR`, and so does an active save naming an organization that does not exist.
- **A package copied into the environment** (`installModes: ['unmanaged']`, or a duplicated base) may carry `pull` jobs. A code job is refused by name, when the stack is defined and before the copy writes anything.

A stored job is scheduled by `StoredPullJobsPlugin` (`@objectstack/runtime`), which `os serve`, `os start` and `os dev` compose. A host that builds its own kernel adds it; until it does, a job write answers `501 NOT_IMPLEMENTED` and stores nothing.

`@objectstack/spec/system` exports `isPullOnlyJob`. A mutation projector registered with `registerMutationProjector` may return `{ notice }`.
