---
'@objectstack/metadata': patch
---

fix(metadata): an app the server booted with stops serving its items once it is uninstalled on the running server

Clause-②: no
Metadata-protocol: none

After an app the server booted with was uninstalled on the running server, the metadata service kept the app's items, so `GET /api/v1/meta/form/NAME` and `GET /api/v1/meta/form` still served the app's own form until a restart. An app installed on the running server already answered 404. The metadata service now follows the package registry's uninstall notice and withdraws the uninstalled package's items from memory, for every type, whichever door ran the uninstall. Stored rows are untouched: a stored row bound to no package keeps its own slot and is served again once the app's item is gone.
