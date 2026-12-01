---
'@objectstack/spec': minor
'@object-ui/plugin-detail': minor
'@object-ui/app-shell': minor
'@objectstack/platform-objects': minor
'@objectstack/metadata-core': minor
---

feat: an object can keep its record page from pinning the overview, with `pinOverview: false`

Clause-②: yes (widening) — `ObjectSchema` gains the optional boolean `pinOverview`; `RecordPageColumns` gains the optional `pinOverview` prop, and `recordPagePinsDetails` an optional fourth argument of the same name
Metadata-protocol: added

On a wide desktop full record page the overview (the record's own fields) is pinned to a left column beside the other tabs. An object can now turn that off with `pinOverview: false`: the page keeps the overview as its first tab, open by default, and lays its fields out by width in up to three columns, as a page whose overview is its only tab does, at any width and also when the overview holds a related table. Leaving the key out, or writing `true`, keeps the page exactly as before. Only the desktop full standard record page reads it: the side preview and a phone never pin, so they look the same either way, and print pages and authored `kind: 'full' | 'html' | 'react'` pages do not read it. An object extension cannot write it (refused with a message naming `ObjectSchema.pinOverview`), and a non-boolean value is refused at parse. The object metadata form offers it as a switch; an untouched switch writes nothing.

Nothing to migrate.
