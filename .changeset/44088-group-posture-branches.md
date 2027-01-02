---
'@objectstack/core': patch
'@objectstack/objectql': patch
'@objectstack/plugin-audit': patch
'@objectstack/plugin-security': patch
'@objectstack/plugin-sharing': patch
'@objectstack/service-knowledge': patch
'@objectstack/service-storage': patch
---

refactor(core,objectql,plugin-security,plugin-sharing,service-knowledge,service-storage)!: the branches of the retired tenancy posture `group` are gone

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches the posture

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, metadata value or stored row changes; what leaves is one optional input of an exported function of `@objectstack/core` and the branch that read it, for a posture that a deployment cannot start with -->

**BREAKING** for a host that calls the code itself. `TenantLayer0Input` of `@objectstack/core` has no `accessibleOrgIds` any more, and `computeTenantLayer0Verdict` no longer answers `organizations`. Fix: delete `accessibleOrgIds` from the call. Under `single` and `isolated` it was never read, so the answer stays the same.

Nothing changes for a deployment. `OS_TENANCY_POSTURE=group` is refused at start with the same message as before, and `single` and `isolated` answer as before. A host that registers a `tenancy` service of its own and lets it answer `group` now gets the rule of `isolated`: the active organization. On such a host an API key that names no organization is refused with `organization_required`, and `servedOrganizations` answers the active organization alone. Fix: answer `isolated`; "Moving a `group` deployment" in the tenancy modes page says what to do with the organizations.

The adapter contract of `@objectstack/service-knowledge/testing` runs its organization case under `isolated`, no longer under `group`. An adapter that passed before still passes.
