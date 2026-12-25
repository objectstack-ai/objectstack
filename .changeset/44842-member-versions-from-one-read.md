---
"@objectstack/metadata-protocol": patch
---

perf(metadata-protocol): opening an app costs no more store reads when its views, pages and dashboards are customized

Clause-②: no
Metadata-protocol: none

An item read answers a `version`, the token a save sends back as `If-Match`. For an item with a stored row of its own, that token took a `sys_metadata` statement by itself, after the statement that had already read the row. The first `GET /meta/app/:appId/bundle` after a metadata change sent it once for each customized object, view, page and dashboard of the app. The token is now made of the row the read already holds, so the bundle sends as many statements with every member customized as with one.

The answer does not change, byte for byte, its `ETag` included. The version now always names the row whose body is served. Before, when another server had written the row in between, a read could serve the older body with the newer version, and a save sending it back overwrote that change without a word; such a save is now refused with `409`.

The store is still asked for the version by a read made while authoring, with `OS_METADATA_OVERLAY_CACHE_TTL_MS=0`, and for a stored row that carries no checksum (every save writes one).
