---
'@objectstack/metadata-protocol': minor
'@objectstack/runtime': minor
'@objectstack/cloud-connection': minor
'@objectstack/cli': minor
'@objectstack/rest': minor
'@objectstack/spec': minor
---

feat(packages)!: a package author's package can no longer declare a platform namespace, `scope: 'system'` or a `com.objectstack.` id

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered package-platform-reserved-markers-refused -->

**BREAKING** accept-set narrowing of the package install and publish doors. Three manifest values mark a package as the platform's own: a namespace `ManifestSchema.namespace` reserves (`base`, `system`, `sys`), `scope: 'system'`, and an id under `com.objectstack.`. The platform's packages load with the runtime and never come through an install or publish door, but those doors accepted an author's package that carried one, and readers then took it for the platform's (the kernel's permission-set holders, actions kept in scope in every app).

Each door now refuses such a package, naming every marker it declares, and installs or publishes nothing. The HTTP doors answer `400 INVALID_REQUEST` with the markers in `details.marker` / `details.markers`:

- `POST /api/v1/packages` (a `scope: 'system'` manifest was already refused there by the install manifest's own schema);
- the local marketplace install, for the package and every package it bundles (`502` when the marketplace's own snapshot carries the marker);
- `POST /api/v1/packages/publish`, before the package service is asked;
- `os package publish`, before anything is uploaded; a command answers no status, so it prints the same message and exits 1.

A platform app's paired customization package (`com.objectstack.workbench.custom`) is not refused: the ensure door derives its id from the base, and it is how an administrator's customization of that app moves between environments. Its namespace and scope are still judged.

A package that was installed before this change keeps loading; `os doctor` reports it under `Installed packages` with its markers and the remedy. The `os init --template plugin` scaffold now writes `com.example.plugin-<name>` instead of a `com.objectstack.` id, and the REST and client SDK docs use an author's id in their install examples.

`@objectstack/metadata-protocol` exports `platformReservedMarkerRefusal(manifest, { packageId?, action? })`, the one predicate the doors and doctor share; `@objectstack/rest` now depends on it at runtime (it was a dev dependency). Fix: `namespace: 'sys'` (or `base`, `system`) → a namespace of your own; `scope: 'system'` → `scope: 'project'`; `id: 'com.objectstack.helpdesk'` → an id under your own reverse domain (`com.acme.helpdesk`). Rebuild the package and install or publish it again. `os migrate meta --from 18` lists the entry `package-platform-reserved-markers-refused`.
