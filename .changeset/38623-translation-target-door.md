---
'@objectstack/lint': patch
---

feat(lint): the metadata save door advises on a translation key nothing declares

Clause-②: no
Metadata-protocol: none

A `translation` item saved or published over the metadata API (Studio, REST `/meta`, an MCP or AI author) that names a key nothing declares now gets a `translation-target-unknown` advisory on the save and publish answer (`advisories`, severity `warning`). Before this, no rule ran on a `translation` write: the item was accepted as valid while `os validate` refused the same key.

The door never refuses such a write. A published item that names a key an upgrade removed still loads and saves, and `os validate` keeps reporting it at `error`.

The door judges only the families its per-write snapshot carries: `objects.NAME` (not when the write's package closure narrowed the objects), `objects.NAME.fields.FIELD` and the field's inline `options`, `objects.NAME._validations.RULE`, `objects.NAME._milestones.FIELD.VALUE`, and `permissions.NAME`. Every other family is not judged at the door, because the snapshot carries no collection to resolve it against. That covers apps and their navigation (platform-contributed items included), views, sections, tabs, related lists, actions, dashboards, forms, pages, picklists, positions, reports, mappings, books, flows and hooks. `os validate` still judges all of them.
