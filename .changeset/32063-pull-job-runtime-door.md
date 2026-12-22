---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': minor
'@objectstack/metadata': minor
'@objectstack/runtime': minor
'@objectstack/cli': minor
---

feat(runtime): a pull job can be created, changed and deleted on a running system, and is scheduled as it is saved

Clause-②: yes (narrowing)
Metadata-protocol: added
Skills-docs: none owed — no skill states the rule; `content/docs/automation/jobs.mdx` is updated here

<!-- adr-0087: not-required (no-migration-prescription) nothing authorable is removed or renamed and no stored row is rewritten: a runtime write that was refused is accepted for one run form, and the answer gains an optional key; what narrows is one delete, of a leftover row a packaged job's name seals, and that row never runs, so nobody has to act -->

`PUT /api/v1/meta/job/<name>` takes a job whose only run form is `pull` (ADR-0153 D11). Every runtime write of a `job` was refused `403 NOT_CREATABLE` before, because nothing scheduled a stored one.

- **It runs without a restart.** The write is answered once the job service holds the schedule. An edit replaces it, a delete or `enabled: false` stops it, a restart schedules it again, and in a cluster every node follows. `sys_job` holds it as `runtime:<packageId>:<name>` (`runtime:<name>` when it is bound to no package), so it never replaces a packaged job of the same name.
- **The answer says what did not happen.** `projectionApplied` gains an optional `notice`: the job is stored and this deployment does not run it (packaged scheduled work is off, or there is no job or automation service), or its mapping is not there yet. A job that is stored and may not run answers `success: false` with the reason in `error`.
- **Two packages may each hold a job of one name.** `job` is stored per `(package, name)`, so `GET /api/v1/meta/job/<name>/history` and `POST /api/v1/meta/job/<name>/rollback` take `?package=`, and refuse a name two packages hold (`409 RESOURCE_CONFLICT`, naming both) when none is given. Each write's `projectionApplied` is about the written job alone.
- **Publishing a package's drafts says it too.** `POST /api/v1/packages/<id>/publish-drafts` answers a job that was published and is not scheduled as a `job-not-scheduled` advisory on its `published[]` entry, and a notice as `job-schedule-notice`.
- **A job that runs code stays in its package.** A `body` or a `handler` answers `400 VALIDATION_ERROR` and stores nothing; beside a `pull`, the job schema's own `422` answers first.
- **Under the `group` and `isolated` tenancy postures** a job that declares no `organization` answers `422 VALIDATION_ERROR`, and so does an active save naming an organization that does not exist. One name in a package is one job: saving it for another organization moves it there, and the answer's `notice` says it no longer runs in the first.
- **A package copied into the environment** (`installModes: ['unmanaged']`, or a duplicated base) may carry `pull` jobs. A code job is refused by name, when the stack is defined and before the copy writes anything.

**A `job` row left over from before** that is bound to no package, under a name an installed package ships, is sealed now, as a row of the other sealed types is: it never runs, no read serves it, and the packaged job runs as before. The delete naming no package answers `403 NOT_OVERRIDABLE` while a package ships the name (a kernel booted without an environment id removed it before), so no metadata door removes the row then, and it needs no removal: the boot log names it. Once no package ships the name, the row is a stored job of its own, which runs if it is a `pull` job, and `DELETE /api/v1/meta/job/<name>` removes it.

A stored job is scheduled by `StoredPullJobsPlugin` (`@objectstack/runtime`), which `os serve`, `os start` and `os dev` compose. A host that builds its own kernel adds it; until it does, a job write answers `501 NOT_IMPLEMENTED` and stores nothing.

`@objectstack/spec/system` exports `isPullOnlyJob`. A mutation projector registered with `registerMutationProjector` may return `{ notice }`.
