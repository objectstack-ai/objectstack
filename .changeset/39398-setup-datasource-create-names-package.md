---
'@objectstack/service-datasource': patch
'@objectstack/metadata-protocol': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
---

fix(service-datasource): a datasource created in Setup is saved through the kernel save, into a named package, and a create naming none is refused `422 WRITABLE_PACKAGE_REQUIRED`

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none here — skills/** teach no Setup datasource create; the one docs sentence about it (content/docs/data-modeling/external-datasources.mdx, "A datasource created in Setup") is outside this change's surface and is named in the PR for the seat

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

One-line fix: name the writable package the new datasource belongs to. Existing package-less datasources keep saving in place.
