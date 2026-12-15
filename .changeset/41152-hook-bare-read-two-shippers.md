---
'@objectstack/objectql': patch
---

fix(objectql)!: a bare read of a hook two packages hold is refused naming both, never the first registered

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export signature changes, and no stored row is rewritten; what narrows is the answer of a by-name hook read or delete, which has no rewritten form: the caller names the package, reads the environment's own hook with no caller package, declares its dependency on the one package meant, or enables the package that holds the hook -->

**BREAKING** answer narrowing of the by-name `hook` read and of the hook delete that names no package. No switch restores the old behaviour.

`hook` joins `PACKAGE_SCOPED_READ_TYPES`, so a by-name hook read resolves by `(package, name)` (ADR-0150 D3, D5), as every other package-scoped type's does. These answers change:

- **Two enabled packages ship a hook of one name.** FROM the first registered package's hook TO `409 RESOURCE_CONFLICT` naming both, at `GET /api/v1/meta/hook/NAME` and its `/layers` read with no `?package=`, and in process at `getMetaItem` and `getMetaItemForExecution` with no `packageId`, `SchemaRegistry.resolveItem('hook', NAME)`, `MetadataFacade.get('hook', NAME)` and `MetadataFacade.getEntry('hook', NAME)` (which now throws the refusal; `exists` still answers `true`).
- **One package ships a hook and another package stores its own hook of the name.** The `/meta` read refused this already; in process, `resolveItem`, `MetadataFacade.get` and `getEntry` with no caller package FROM the stored hook TO the same `409`, and the shipper reading as itself (`resolveItem('hook', NAME, SHIPPER)`) FROM the stored hook TO its own.
- **The delete naming no package** of such a name (`deleteMetaItem` with no `packageId`, which the REST door's `DELETE /api/v1/meta/hook/NAME` calls): FROM a no-op success TO `409 RESOURCE_CONFLICT` naming both and asking for the package; nothing is deleted.
- **A hook only disabled packages hold** (one or several, all disabled): in process, `SchemaRegistry.resolveItem`, `MetadataFacade.get` and `MetadataFacade.getEntry` FROM the disabled package's hook TO nothing, and `MetadataFacade.exists` FROM `true` TO `false` (the `/meta` read served nothing already). The delete naming no package FROM a no-op success TO `409 RESOURCE_CONFLICT`, "held by no enabled package"; nothing is deleted.
- **A reader that names its own package P** (`SchemaRegistry.resolveItem('hook', NAME, P)`, `MetadataFacade.get('hook', NAME, P)`) now gets ADR-0150 D3's whole ladder (P's own hook, else the one holder in P's declared dependency closure) in place of `getItem`'s order (a package's stored hook row, else P's own composite, else the first registered anywhere). Measured: the environment's own hook (D3 (a)) and a hook only packages outside P's closure hold go FROM served TO `409 RESOURCE_CONFLICT` (`outside-closure`); two holders inside P's closure, P holding none, FROM the first registered TO `409` (`ambiguous-in-closure`) naming both; P holding none and one holder in its closure that ships the hook, FROM an outside hook TO the one in reach, where the outside hook is a shipped hook registered before it, or a hook a package outside the closure stores as its own, in either registration order. P's own shipped hook is served as before, except beside another package's stored hook of the name, where it moves FROM the stored hook TO P's own (the second item above). No first-party caller reads a hook this way.

The fix for a caller: name the package that holds the hook meant. Over REST, `?package=PKG` or the qualified path `/api/v1/meta/hook/NAMESPACE/NAME`; in process, `packageId` on `getMetaItem` / `deleteMetaItem`, which already answered each package's own hook and still do; `MetadataFacade.get` with a package in place of `getEntry`. A reader naming its own package P: for the environment's own hook, read with no caller package; for a hook another package holds, declare P's dependency on that one package (two holders in P's closure stay refused: read the one meant by `packageId`). For a hook only disabled packages hold, enable the package.

A corrected answer rides along: with one of two holders disabled and registered first, in-process `resolveItem` and `MetadataFacade.get` served the DISABLED package's hook; they now serve the enabled package's, as `/meta` already did.

`os migrate stored-references` now also reports a package-less stored hook row whose name two or more packages hold, as it does for the other package-scoped types (read, not measured).

Unchanged: a hook name one enabled package holds, the environment's own hook for a caller with no package, a name nothing holds (not found), a package-less stored hook row beside one or two shippers (declined, as before) or alone (served), the save (a shipped hook is sealed: `403 NOT_OVERRIDABLE`), the history read (a hook is not stored per package), and hook binding and dispatch, which never read a hook by name: both packages' hooks of one name still bind and run.
