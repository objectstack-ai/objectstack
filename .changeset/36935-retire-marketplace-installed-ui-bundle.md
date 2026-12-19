---
'@objectstack/cloud-connection': patch
---

feat(cloud-connection)!: the empty `MARKETPLACE_INSTALLED_UI_BUNDLE` is no longer exported, and `MarketplaceInstallLocalPlugin` no longer registers it

Clause-②: no (narrowing) — removes one published `@objectstack/cloud-connection` runtime export, `MARKETPLACE_INSTALLED_UI_BUNDLE`; no metadata key is added or narrowed
Metadata-protocol: none

<!-- adr-0087: not-required (runtime-export-retired @objectstack/cloud-connection#MARKETPLACE_INSTALLED_UI_BUNDLE) A published runtime export of `@objectstack/cloud-connection` with no metadata surface of its own: an in-memory plugin manifest, registered by `MarketplaceInstallLocalPlugin` at `kernel:ready`, never a stored row. It had carried no page and no navigation entry since the Installed Apps entry retired. No spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite; the compiler carries the break. -->

- `MARKETPLACE_INSTALLED_UI_BUNDLE` -> delete (the bundle was empty; nothing replaces it)

The bundle `com.objectstack.cloud-connection.marketplace-installed-ui` carried no page and an empty `navigationContributions` since Setup's "Installed Apps" entry moved to Setup › Packages. It stayed exported so that hosts which imported and registered it kept compiling; cloud no longer imports it (cloud#5883); hotcrm never did.

- **What changes.** `@objectstack/cloud-connection` no longer exports `MARKETPLACE_INSTALLED_UI_BUNDLE`, and `MarketplaceInstallLocalPlugin` no longer registers a manifest with that id at `kernel:ready`, so the engine no longer lists a package `com.objectstack.cloud-connection.marketplace-installed-ui`.
- **Visible effect.** The bundle's row leaves `GET /api/v1/packages` (the registry listed it as a package named "Marketplace Installed UI", `scope: 'system'`, `type: 'plugin'`), so the Studio developer package list loses its "Marketplace Installed UI" (System) row.
- **Precedent.** The same kind of retirement, one member of this export, shipped in 18.0.0 (a237d7f, #24200): `MARKETPLACE_INSTALLED_UI_BUNDLE.pages` was deleted with the same `runtime-export-retired` note.
- **Unchanged.** No page and no Setup entry: the bundle added neither. "Browse Marketplace" (`MARKETPLACE_BROWSE_UI_BUNDLE`) and Setup › Packages are not touched.

**BREAKING** for code that imported `MARKETPLACE_INSTALLED_UI_BUNDLE` from `@objectstack/cloud-connection`. No metadata changes.

- FROM `MARKETPLACE_INSTALLED_UI_BUNDLE` TO nothing: delete its import and the register call it was passed to. The bundle registered nothing visible.
