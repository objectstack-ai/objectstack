---
'@objectstack/types': patch
'@objectstack/trigger-schedule': patch
'@objectstack/runtime': patch
'@objectstack/service-automation': patch
'@objectstack/spec': patch
'@objectstack/cli': patch
---

refactor(types,trigger-schedule,runtime)!: scheduled work no longer carries the rule of the retired tenancy posture `group`

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches the posture

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, metadata value or stored row changes; what leaves is one member of an exported type of `@objectstack/types` and the branches that read it, for a posture that a deployment cannot start with -->

**BREAKING** for a host that builds a scheduled-work policy by hand. `ScheduledRunOwnership` of `@objectstack/types` is `'unscoped' | 'declared'`; `'per-record'` is gone. Fix: for a host with one organization write `posture: 'single'`, `requiresActingOrganization: false`, `runOwnership: 'unscoped'`; for a host with several write `posture: 'isolated'`, `runOwnership: 'declared'`, `requiresActingOrganization: true`, and declare `organization` on each scheduled flow and job. A policy that still says `'per-record'` is a type error; in plain JavaScript the value is no longer read: a scheduled flow or job that names no organization runs and carries none, one that names an organization runs as it.

Nothing changes for a deployment. Under `single` a scheduled flow or job that names no organization runs and carries none. Under `isolated` it must name one or it is not scheduled. `OS_TENANCY_POSTURE=group` is refused at start with the same message as before. `os doctor` no longer describes what a scheduled flow owes under `group`.
