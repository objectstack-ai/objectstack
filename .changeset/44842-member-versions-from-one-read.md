---
"@objectstack/metadata-protocol": patch
"@objectstack/runtime": patch
---

perf(metadata-protocol): opening an app costs no more store reads when its views, pages and dashboards are customized

Clause-②: no
Metadata-protocol: none

An item read answers a `version`, the token a save sends back as `If-Match`. For an item with a stored row of its own, that token took a `sys_metadata` statement by itself, after the statement that had already read the row. The first `GET /meta/app/:appId/bundle` after a metadata change sent it once for each customized object, view, page and dashboard of the app. The token is now made of the row the read already holds, so the bundle sends as many statements with every member customized as with one.

The answer does not change, byte for byte, its `ETag` included. The version is made of the row the read holds. Before, when another server had written the row in between, a read could serve the older body with the newer version, and a save, publish or delete sending it back as `If-Match` overwrote that change without a word; it is now refused with `409 METADATA_CONFLICT`.

After that `409`, read the item through the layered read (`GET /api/v1/meta/:type/:name/layers`), which asks the store, with the same `package` and `member` as the first read; without them it can answer another row. Take the new body and its `overlayVersion`, make the change on it, and save again. A `null` `overlayVersion` means that the row was deleted, so the next save without `?mode=draft` creates it: send `If-None-Match: *` in place of `If-Match`. Saving the old body with the `currentVersion` of the refusal overwrites the other change, and a plain read on the same server can answer the older body for up to `OS_METADATA_OVERLAY_CACHE_TTL_MS` (30 s by default).

Setup's adjustment of a position takes the stored row and its version from the store, so a request that states the version stored now is not refused on a server that still holds the older row.

The store is still asked for the version by a read made while authoring, with `OS_METADATA_OVERLAY_CACHE_TTL_MS=0`, and for a stored row that carries no checksum (every save writes one).
