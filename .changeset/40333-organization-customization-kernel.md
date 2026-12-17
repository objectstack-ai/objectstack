---
"@objectstack/spec": minor
"@objectstack/metadata-core": minor
"@objectstack/metadata-protocol": minor
"@objectstack/runtime": minor
"@objectstack/client": minor
"@objectstack/objectql": patch
"@objectstack/service-package": patch
---

Clause-②: yes (widening)
Metadata-protocol: added

The deployment's one organization customization package (ADR-0146 D3) can now be created, and is held as the ADR says.

- **Its ensure door.** `POST /api/v1/packages/ensure-organization-customization` creates the package on the first ask (`201`, `created: true`) and answers it unchanged after (`200`): id `com.objectstack.organization-customization`, namespace `org_customization` (declared, never derived), name "Organization customization", a writable, authored package in the registry and in `sys_packages`. The door reads no body and no query. It is gated like the install door: `manage_metadata`, and under a wall the platform operator alone. A package already installed under the id with another namespace is refused `409` and never adopted. The namespace held by another package is refused `422 NAMESPACE_CONFLICT`. The protocol verb is `ensureOrganizationCustomizationPackage` (`@objectstack/metadata-protocol`), and the SDK method is `client.packages.ensureOrganizationCustomization()`.
- **Five refused acts.** The package is never disabled, never uninstalled or deleted, never the source of a duplicate, its manifest is never edited over the API, and it is never installed disabled. Each door refuses the act `409 RESOURCE_CONFLICT` before anything is written. The protocol's uninstall guards and the install primitive refuse it too, and a durable disable record for it is not replayed at boot.
- **A third served verdict.** Package rows (`GET /packages`, `GET /packages/:id`) now carry `uninstallable` beside `writable` and `disableable`. It is the uninstall door's own verdict: `true` for a writable package, and `false` for a read-only one and for the organization customization package, which is writable. Offer Delete from `uninstallable`, never from `writable`. `disableable` is now `false` for that package.
- **Which doors admit its id.** `POST /api/v1/packages`, the ensure door and the `sys_packages` boot hydration admit the id under `com.objectstack.` only with the namespace `org_customization`. `POST /api/v1/packages` also takes only the manifest the ensure door writes, unchanged: any other name, version, type, dependency or key is refused `400`, and an install over an installed package under the id (`overwrite: true`) is refused `409` as a manifest edit. The marketplace's local install admits it too, writing an export of the package into the deployment's own (see the type-gate changeset). The publish doors, `os doctor`, a duplicate's target and the unmanaged import still refuse it, and their refusal names the ensure door. `@objectstack/metadata-core` exports the predicates (`isOrganizationCustomizationManifest`, `isInstalledOrganizationCustomizationPackage`) and the refusal sentences. The reserved-marker predicate takes `admitOrganizationCustomization`.

"The package" always means the id AND the namespace. A package installed by hand under the id with any other namespace keeps every act it had.
