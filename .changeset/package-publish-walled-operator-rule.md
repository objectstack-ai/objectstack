---
'@objectstack/rest': patch
---

fix(rest)!: publishing a package follows the walled-catalog rule every other package write follows

Clause-②: no (narrowing) — under a walled tenancy posture (`isolated`, `group`) `POST /api/v1/packages/publish` asks, after the `manage_metadata` capability, the rule the other package write doors ask, so it admits the platform operator only. Nothing is widened: no export, error code or status is added.
Metadata-protocol: none

<!-- adr-0087: not-required (already-registered 18.walled-catalog-package-writes-retired) The rule and its remedy are that registered entry's: under a walled posture a package write is the platform operator's. This door asks the same verdict; no key of any schema is added, removed, renamed or re-shaped, and nothing stored needs a rewrite. -->

**BREAKING** accept-set narrowing on `POST /api/v1/packages/publish` (and its `/environments/:environmentId` mount), only under a walled tenancy posture.

ADR-0131 D12 items 7–8 make every write to a walled environment's catalog the platform operator's. The publish door now asks that rule (`walledCatalogWriteVerdict`) after the `manage_metadata` capability, as the `/packages` and `/meta` write doors do, and answers any other caller `403 PERMISSION_DENIED` with the rule's own sentence. When the tenancy posture cannot be read, the door answers `503 SERVICE_UNAVAILABLE`.

Unchanged: the platform operator under any posture, and every caller of a deployment that runs `single` or composes no `tenancy` service. A caller without `manage_metadata` is still told which capability the door requires.

On a walled deployment, publish with the platform operator's account.
