---
'@object-ui/app-shell': patch
'@object-ui/layout': patch
---

fix(layout): the menu marks the entry a person sees, not a hidden one of the same page

Clause-②: yes (widening)
Metadata-protocol: none

An app may list a page twice and show each person one of the two entries, by `visible`, `requiredPermissions` or a gate of the group. When the hidden entry came first, the menu took it for the current page: no row was marked, and the group that holds the visible entry stayed closed. The current entry is now chosen among the entries the person sees, in the sidebar, the `nav:menu` block and the bottom bar of `AppSchemaRenderer`. `resolveActiveNavItem` takes the menu's guards as a new optional argument; without them every entry counts, as before.

A visible entry that matches the page less closely now takes the mark when the exact one is hidden. In an app with areas, the choice of the area still counts hidden entries.

No app has to change.
