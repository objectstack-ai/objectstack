---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': minor
'@objectstack/rest': minor
'@objectstack/client': minor
'@object-ui/data-objectstack': minor
'@object-ui/app-shell': minor
---

feat(metadata): a save can say it is a create (`createOnly`), and the door refuses it over an item of that name in the package, published or draft

Clause-②: yes
Metadata-protocol: added

Who sees it: anyone creating an item in App Studio, and any client of `PUT /api/v1/meta/:type/:name` that creates.

- **Before:** a create sent the first-write pin (`If-None-Match: *`), which the door refuses only when a row of the SAME lifecycle is there. A create saves a draft, so a published item of the same name with no pending draft passed it, and the publish that followed replaced the live item. A permission set's holders lost their grants at once, with no notice.
- **Now:** `SaveMetaItemRequestSchema` has an optional `createOnly` key. With `createOnly: true` the save is refused `409 METADATA_CONFLICT` (the existing conflict envelope, with the held row's `currentVersion`), and nothing is written, when the name already has a row in the target package in either lifecycle: the published item or a pending draft. A same-named item in ANOTHER package is not judged, so it stays creatable there (ADR-0150 D2/D9). The check runs again inside the write's transaction, and the write is pinned as a first write, so a row stored between the check and the write is refused too.
- **On the wire:** `?createOnly=true` on `PUT /api/v1/meta/:type/:name`, on `RestServer` and on the runtime dispatcher alike. It takes `true` or `false`, exactly; any other value is refused `400 VALIDATION_ERROR`, never read as either. `@objectstack/client`'s `meta.saveItem` options and `@object-ui/data-objectstack`'s `MetadataClientSaveOptions` carry it as `createOnly`. The Studio create page and the object and flow create dialogs send it.
- **Unchanged:** without `createOnly` (or with `false`) a save behaves exactly as before. `If-None-Match: *` still means "no row of this lifecycle", so an edit's first draft over a published item still saves.
