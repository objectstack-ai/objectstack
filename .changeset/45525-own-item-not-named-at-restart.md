---
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
'@objectstack/plugin-security': patch
---

fix(metadata-protocol): a restart no longer asks to delete an app's own item that shares its name with another package's item

Clause-②: yes (widening)
Metadata-protocol: none

An app made in Studio can hold a flow, page, action or hook under a name that another installed package ships. Both are served and both run. At every restart, two log lines said otherwise about the app's own item, and both were wrong:

- `[metadata_sealed_overlay_unserved]` said that no read serves the stored row, and how to delete it.
- The upgrade report counted such a flow among the stored flows that never run, and did the same for a flow customized in the package's own `<X>.custom` package.

Neither names these items now. Nothing was deleted or switched off by either line, and no stored row changes. A row that really is not served is still named, with the same words. That line now comes at the end of the start, once every installed package is back.

`@objectstack/plugin-security` now depends on `@objectstack/metadata-protocol`, which `@objectstack/objectql` already brings.

`loadMetaFromDb` of `@objectstack/metadata-protocol` takes `{ holdSealedOverlayReport: true }`, for a host that registers packages after the load: the line is then not written by the load, and is returned as `sealedOverlayReport` for the host to call. Without the option nothing changes.
