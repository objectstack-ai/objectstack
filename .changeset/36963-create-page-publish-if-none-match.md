---
'@object-ui/app-shell': patch
---

fix(studio): an item created on the metadata create page no longer replaces a same-name item another writer published first

Clause-②: no
Metadata-protocol: none

The metadata area's create page (used to create a permission set and every other type that is created there) now publishes the new item as a create (`If-None-Match: *`, beside the existing pin on the draft the create wrote). An item another writer published under the same name in the same package, between the create's draft write and its publish, is refused instead of being replaced. The create's own draft is taken back, the page stays on the create form, and the author is told the name is taken, in the same sentence a taken name gets when the draft write itself is refused. No prop or metadata changed. Nothing to migrate.
