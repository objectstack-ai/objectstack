---
'@objectstack/spec': patch
'@objectstack/skills': patch
---

docs(spec,skills): three published texts state what the platform does about package-addressed names

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only; no behaviour changes and nothing an author can write changes.

- **`ToolSchema.name` and `SkillSchema.name`** (`@objectstack/spec/ai`): the declaration comment said the name is "globally unique". A tool or skill name is held per package namespace (ADR-0150): packages of two namespaces may each hold the same name, and a by-name read that names no package refuses a name two packages hold, `409 RESOURCE_CONFLICT` naming both.
- **`DiffMetaItemRequestSchema`** (`@objectstack/spec/api`): the `fromVersion` and `toVersion` descriptions said a named version is refused `404 VERSION_NOT_FOUND` when it has no history row of the holder `packageId` names, and that the default `to` side is that holder's own active row. Both are also true of a request naming no package where one row slot holds the name. The generated reference `docs/references/api/protocol.md` follows.
- **`objectstack-platform`** (`references/bootstrap.md`, Customizing an installed package): the sentence that a pre-D11 unbound Setup row wins over the base's until `os migrate packageless-overlays` moves it now carves out `doc` beside one enabled holder. There the package-less stored row is that holder's unserved leftover, and every read naming no package answers the holder's doc. To keep such a row's wording, save it as a declared override in the holder's paired customization package.
