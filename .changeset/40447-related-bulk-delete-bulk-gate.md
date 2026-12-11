---
'@object-ui/plugin-detail': patch
---

fix(plugin-detail): a related list offers bulk delete only where the child object serves `bulk`

Clause-②: no
Metadata-protocol: none

The related tab's floating bar deletes the selected rows in one batch call, which the server refuses with a 405 on an
object whose effective API operations (`/me/permissions` `apiOperations`) leave out `bulk`. The bar now asks that same
set, as the related list's "Add existing" already does: without `bulk` it offers no bulk delete, so a reader is no
longer sent through a confirm that only ends in an error. Each row's own delete is unchanged, and an object with no
operation set handed down (unrestricted, or no permission provider) keeps the bulk delete as before.
