---
'@objectstack/cloud-connection': patch
---

fix(cloud-connection): the install door judges the manifest it installs

Clause-②: no
Metadata-protocol: none

`POST /api/v1/marketplace/install-local` now judges a package on exactly the manifest it installs. A package body declares its manifest once, either flat or nested once under `manifest:` beside its collections, as `os build` writes it. A body that declares its manifest a second time is refused with `PLUGIN_MANIFEST_INVALID` (400 for an inline manifest, 502 for a marketplace snapshot) before anything is installed or written. `manifest` was never a package-manifest key, so no package built by `os build` is affected. Nothing to migrate.
