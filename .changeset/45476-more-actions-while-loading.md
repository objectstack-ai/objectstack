---
'@object-ui/components': patch
'@object-ui/app-shell': patch
---

fix(ui): the More actions menu of a record page stays open while the page loads (#45476)

Clause-②: yes (widening)
Metadata-protocol: none

The header's buttons are drawn before the record arrives. A `⋯` menu opened in that moment closed by itself when the record came, and again when a pending approval put its buttons in the header, or when the object's own page replaced the default one. The menu now stays open and gains its entries as they arrive, on a desktop and on a phone. The keyboard stays in the menu, and Escape returns it to the `⋯`.

- `page:header` keeps one action row for the loading and the loaded record: in the host's bar on a desktop, in the record's own header elsewhere.
- Whether the menu is open is passed on to the header that takes over: new type `RecordHeaderMoreMenu` on `@object-ui/components`, and an optional `moreMenu` on `RecordHeaderGroupParts` and on `RecordHeaderState`. A host or group that does not use it works as before.
