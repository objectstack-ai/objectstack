---
'@objectstack/metadata-protocol': patch
---

The boot census `metadata_sealed_overlay_unserved` no longer tells you to delete a stored row that the delete door refuses. When the row sits beside the one enabled package that ships its name, the census now names that package's paired customization package as the place for the change.

Clause-②: no
Metadata-protocol: none

A package-less stored row whose name one enabled read-only package ships is that package's customization. This covers a type with a declared-override channel: flow, action, page, app, dataset, doc, book or mapping. The census line now says to save the change as a declared override in `ID.custom` (`overrides: { package: ID, basedOn: VERSION }`). It also says the stored row stays at rest, served by no read, and needs no delete. Before, the line said to delete the stored row. While a code package ships the name, that delete answers `403 NOT_OVERRIDABLE` (sealed against removal) for doc, flow, action and mapping. Every other row keeps its remedy word for word. Only the log line changes: no door, read or stored row behaves differently.
