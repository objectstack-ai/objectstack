---
'@objectstack/service-datasource': minor
'@objectstack/metadata-protocol': minor
'@objectstack/spec': minor
'@object-ui/app-shell': minor
---

fix(service-datasource): a datasource created in Setup is saved through the kernel save, into a named package, and a create naming none is refused `422 WRITABLE_PACKAGE_REQUIRED`

Clause-②: yes (narrowing) — narrowed: a Setup datasource create naming no package is refused, and an edit of a datasource whose stored config or pool the schema refuses is refused until it sends the block corrected; widened in the same change: the `@objectstack/spec/kernel` exports `getMetadataTypeCarryForwardRetirement` and `MetadataCarryForwardRetirement`
Metadata-protocol: narrowed
Skills-docs: updated here — content/docs/data-modeling/external-datasources.mdx (a datasource created in Setup is saved into the writable package the request names; skills/** teach no Setup datasource create)

<!-- adr-0087: registered setup-datasource-create-names-package -->

**BREAKING** accept-set narrowing (ADR-0070 D1; ruling record 7408558495).

- **Before:** `POST /api/v1/datasources` (the Setup "Datasources" create) inserted its row straight into the metadata table, bound to no package, so it was the one create door the kernel's package-less create judgment never saw.
- **Now:** the door's create, edit (`PATCH /api/v1/datasources/{name}`) and credential migration (`POST /api/v1/datasources/{name}/migrate-credential`) are saved through the kernel save, and every judge of that save answers them. A create names its package with `package` in the request body; naming none answers `422 WRITABLE_PACKAGE_REQUIRED` in this door's words, the writable packages on `error.details.writablePackages`, nothing stored and the secret sealed for the request removed again. An empty or non-string `package` answers `400 VALIDATION_ERROR`. An edit and a migration are saved in the package the row is stored in. No new exemption: the reference to the secret the door has just sealed is stated to the save by server code only (never by any HTTP or MCP door), and passes the own-reference rule only when it is the body's reference and no other stored datasource row holds it. A host with no metadata save answers `503 SERVICE_UNAVAILABLE` instead of writing the row itself.
- **Imports land with their datasource.** An object imported from a datasource added in Setup is saved in the package that datasource is stored in; from a package-less one it still lands loose.
- **Console:** the Setup datasource editor shows the refusal in the server's words with one button per writable package, and picking one sends the create again into that package.
- **Not touched:** the door's delete (`DELETE /api/v1/datasources/{name}`) still removes the row directly.

## FROM → TO

| FROM | TO |
|:---|:---|
| `POST /api/v1/datasources` `{ "name": "wh", "driver": "postgres", … }` | `POST /api/v1/datasources` `{ "name": "wh", "driver": "postgres", …, "package": "my_pkg" }` |
| `PATCH /api/v1/datasources/{name}` `{ "active": false }` on a datasource whose stored `config` or `pool` the schema refuses for anything but an inline credential (answered `400 DATASOURCE_ADMIN_ERROR`, naming the key) | `PATCH /api/v1/datasources/{name}` `{ "active": false, "config": { …the stored config without the key the refusal names } }` |

One-line fix: name the writable package the new datasource belongs to; on the second arm, send the corrected `config` (or `pool`) with the edit. An edit of an existing datasource is saved in place on the body a read serves: the credentials a row stored before inline credentials were refused still holds in `config` are carried forward by the save, so its `label` and `active: false` edits keep saving, and a row whose stored config or pool the schema now refuses for any other reason is refused until the edit sends it corrected.

- **A bound reference retires the inline credential, on every door.** A datasource save whose body binds `external.credentialsRef` no longer carries the driver's inline credential slot (`config.password`; turso's `config.authToken`) forward from the stored row: the row is written without it, and the save names each dropped position on its answer (`advisories`, rule `withheld-key-dropped`; the admin door's update answer as `droppedWithheldKeys`). With a reference bound the connect path never reads that slot. The credential migration (`POST /api/v1/datasources/{name}/migrate-credential`) therefore leaves the reference and no inline password at rest, after a restart too. Former alias spellings and a URL-embedded password are still carried forward, and the migration still reports them as `remaining`.
