---
"@objectstack/spec": minor
---

Clause-②: yes (widening)
Metadata-protocol: added

The deployment's one organization customization package now has a single spelling in the spec. `@objectstack/spec/kernel` (and the browser-safe entry) exports its fixed id `com.objectstack.organization-customization`, its declared namespace `org_customization`, its English name, the two metadata types it takes (`position` and `permission`), and the predicates `isOrganizationCustomizationPackage` and `isOrganizationCustomizationMetadataType`. `@objectstack/spec/api` declares the request and answer of its ensure door, `POST /api/v1/packages/ensure-organization-customization` (`EnsureOrganizationCustomizationPackageRequestSchema`, `EnsureOrganizationCustomizationPackageResponseSchema`, and their types `EnsureOrganizationCustomizationPackageRequest`, `EnsureOrganizationCustomizationPackageRequestParsed`, `EnsureOrganizationCustomizationPackageResponse` and `EnsureOrganizationCustomizationPackageResponseParsed`). The door itself, and the lifecycle refusals that keep the package from being disabled or uninstalled, arrive with the runtime that serves them (ADR-0146 D3).
