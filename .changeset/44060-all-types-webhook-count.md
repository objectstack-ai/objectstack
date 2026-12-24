---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the diagnostics sweep counts the live-only metadata kinds, so Studio's All types directory stops reading "none yet" over a package's webhooks

Clause-②: no
Metadata-protocol: none

`GET /meta/diagnostics`'s unscoped sweep walked the static `DEFAULT_METADATA_TYPE_REGISTRY` alone, while `GET /meta/types` advertises the live set (the engine's SchemaRegistry plus the metadata service's runtime types). A plugin-registered kind with no static registry entry — `webhook`, `connector`, `analytics_cube` — was therefore advertised and drawn as a directory card, but carried no `stats` row: Studio's "All types" page read the webhook card as "none yet" with no count, though the package held webhooks and the type's own list showed them.

The unscoped sweep now walks the static registry **unioned** with that live set (folded to the canonical singular `/meta/types` keys its entries by, and de-duplicated), so every directory tile's per-type count and package attribution resolve. The union is a strict superset of the previous target set — every type counted before is still counted, including the schema-less extension types — and `package`, the scope container, is dropped because it is not an authorable kind. No metadata author can write anything new, and the response wire shape is unchanged.
