---
'@object-ui/app-shell': patch
---

fix(app-shell): Studio's metadata pages no longer download the whole package collection

Every type list and the type directory asked `GET /api/v1/meta/package` on every mount, which answers with each installed package's whole manifest (4.2 MB on a hosted environment), to keep an id and a name per package for a scope pick. In Studio the page's address already names the package, and in the environment scope the list spans every package, so those pages now send no package read. Setup's lists and directory, which do pick a package, read the package summary (`GET /api/v1/packages/summary`, a few KB, answered `304` while unchanged) and resolve and repair `?package=` as before.

Clause-②: no
Metadata-protocol: none
