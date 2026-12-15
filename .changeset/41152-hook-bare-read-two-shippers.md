---
'@objectstack/objectql': patch
---

fix(objectql)!: a bare read of a hook two packages ship is refused naming both, never the first registered

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or public export signature changes, and no stored row is rewritten; what narrows is the answer of a by-name hook read or delete that names no package where two packages ship the name, which has no rewritten form: the caller names the package -->

**BREAKING** answer narrowing of the by-name `hook` read, for a name two enabled packages ship. No switch restores the old behaviour.

`hook` joins `PACKAGE_SCOPED_READ_TYPES`, so a by-name hook read resolves by `(package, name)` (ADR-0150 D5), as every other package-scoped type's does. Where two enabled packages ship a hook of one name, these answered the first registered package's hook and now answer `409 RESOURCE_CONFLICT`, naming both packages:

- `GET /api/v1/meta/hook/NAME` and its `/layers` read, with no `?package=`;
- in process, `SchemaRegistry.resolveItem('hook', NAME)` and `MetadataFacade.get('hook', NAME)` (`exists` still answers `true`);
- the delete naming no package (`deleteMetaItem`, which the REST door's `DELETE /api/v1/meta/hook/NAME` calls): FROM a no-op success ("already at artifact default") TO `409 RESOURCE_CONFLICT` asking for the package.

The fix for a caller is to name the package: `?package=PKG`, or the qualified path `/api/v1/meta/hook/NAMESPACE/NAME`, which already answered each package's own hook and still do.

Unchanged: a hook name one package ships, the environment's own hook, a name nothing holds (not found), the save (a shipped hook is sealed: `403 NOT_OVERRIDABLE`), and hook binding and dispatch, which never read a hook by name: both packages' hooks of one name still bind and run. With one of the two packages disabled, the bare read serves the enabled one's hook, as before.

Also a fix (a widening, not part of the narrowing): with one of the two packages disabled and registered first, in-process `SchemaRegistry.resolveItem('hook', NAME)` and `MetadataFacade.get` served the DISABLED package's hook; they now serve the enabled package's, as the `/meta` read already did.
