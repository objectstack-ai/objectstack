---
'@object-ui/app-shell': patch
---

fix(studio): a new object or automation whose name another writer publishes first is told the name is taken

Clause-②: no
Metadata-protocol: none

The metadata list's create dialog for an object and for an automation already publishes the new item as a create (`If-None-Match: *`), so a same-name item another writer published in the same package between the create's draft write and its publish is refused, not replaced, and the create's own draft is taken back. The dialog now says that refusal as the name being taken, in the same notice a taken name gets before anything is written (with Open when the other item is in the list's package), instead of showing the server's refusal text. Any other publish refusal is shown as before. No prop or metadata changed. Nothing to migrate.
