---
'@objectstack/metadata-core': minor
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/cloud-connection': minor
'@objectstack/cli': minor
'@objectstack/rest': minor
'@objectstack/spec': minor
'@objectstack/service-package': minor
---

feat(packages)!: a package author's package can no longer declare a platform namespace, `scope: 'system'` or a `com.objectstack.` id

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered package-platform-reserved-markers-refused -->

**BREAKING** accept-set narrowing of the package install and publish doors. Three manifest values mark a package as the platform's own: a namespace `ManifestSchema.namespace` reserves (`base`, `system`, `sys`), `scope: 'system'`, and an id under `com.objectstack.`. The platform's packages load with the runtime and never come through an install or publish door, but those doors accepted an author's package that carried one, and readers then took it for the platform's (the kernel's permission-set holders, actions kept in scope in every app).

Each door now refuses such a package, naming every marker it carries, and installs or publishes nothing:

- `POST /api/v1/packages` answers `400 INVALID_REQUEST` with the markers in `details.marker` / `details.markers`, judged on the namespace the package ends up holding (a `scope: 'system'` manifest was already refused there by the install manifest's own schema, `400 VALIDATION_ERROR`, before this check). The install primitive under it asks the same predicate, on the namespace the package ends up holding, so every caller of it does too;
- `POST /api/v1/packages/:id/duplicate`, for the copy's `targetPackageId` and `targetNamespace`, answers `400 INVALID_REQUEST` naming the marker in its message, before anything is copied;
- the unmanaged import, for its `targetPackageId`, is refused by the same install primitive before its base is written;
- the local marketplace install, for the package and every package it bundles, answers `400 INVALID_REQUEST` with the markers in `details` (`502` when the marketplace's own snapshot carries the marker);
- `POST /api/v1/packages/publish` answers `400 INVALID_REQUEST` with the markers in `details`, before the package service is asked;
- `os package publish` and `os plugin publish` print the same message and exit 1, before anything is uploaded.

A platform app's paired customization package (`com.objectstack.workbench.custom`) is exempt at the install doors: the ensure door derives its id from the base, and it is how an administrator's customization of that app moves between environments. The exemption is read from the door's registry and holds only when the base is under `com.objectstack.` itself, installed, not authored, and not a kernel package (scope `system` or `cloud`); `com.objectstack.custom` is never exempt, and the publish doors and `os doctor`, which hold no registry, exempt nothing. The pair's namespace and scope are still judged. ADR-0146 D3 also fixes the organization customization package's id, `com.objectstack.organization-customization`; it is refused until its own ensure door (#40333) admits it. A kernel base's pair an earlier version's ensure door created stays installed and served, and the boot does not report it.

A package that was installed before this change keeps loading; `os doctor` reports it under `Installed packages` with its markers and the remedy, and the boot logs one warning for each `sys_packages` row that carries a marker. The `os init --template plugin` scaffold now writes `com.example.plugin-<name>` instead of a `com.objectstack.` id, and the REST and client SDK docs use an author's id in their install examples.

`@objectstack/metadata-core` exports `platformReservedMarkerRefusal(manifest, { packageId?, action?, installed? })`, the one predicate the doors, doctor and the boot hydration share, and `@objectstack/metadata-protocol` re-exports it; `platformReservedMarkerError(refusal)` and `isPlatformReservedMarkerError(err)` are its thrown carrier, which an HTTP door recognises to answer the markers in `details`. Fix: `namespace: 'sys'` (or `base`, `system`) → a namespace of your own; `scope: 'system'` → `scope: 'project'`; `id: 'com.objectstack.helpdesk'` → an id under your own reverse domain (`com.acme.helpdesk`). Rebuild the package and install or publish it again. `os migrate meta --from 18` lists the entry `package-platform-reserved-markers-refused`.
