---
'@objectstack/spec': patch
'@objectstack/skills': patch
---

docs(spec,skills): three published texts state what the platform does about package-addressed names

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only; no behaviour changes and nothing an author can write changes.

- **`ToolSchema.name` and `SkillSchema.name`** (`@objectstack/spec/ai`): the declaration comment said the name is "globally unique". A tool or skill name is held per package namespace (ADR-0150): packages of two namespaces may each hold the same name, and a by-name read that names no package refuses a name two packages hold, `409 RESOURCE_CONFLICT` naming both. The published description of each `name` follows: "Tool unique identifier (snake_case)" and "Skill unique identifier (snake_case)" now read "Tool identifier (snake_case), unique within its package namespace (ADR-0150)" and the same for a skill, in the JSON schema and in the generated reference pages `tool.mdx` and `skill.mdx`.
- **`DiffMetaItemRequestSchema`** (`@objectstack/spec/api`): the `fromVersion` and `toVersion` descriptions said a named version is refused `404 VERSION_NOT_FOUND` when it has no history row of the holder `packageId` names, and that the default `to` side is that holder's own active row. Both are also true of a request naming no package where one row slot holds the name, and where the read naming no package serves the row-held base and the base's slot is addressed (the case the `packageId` description already gives). The generated reference `docs/references/api/protocol.md` follows.
- **`objectstack-platform`** (`references/bootstrap.md`, Customizing an installed package): the sentence that a pre-D11 unbound Setup row wins over the base's until `os migrate packageless-overlays` moves it now carves out a `doc` one enabled package ships. There the package-less stored row is that package's unserved leftover, and every read naming no package answers the package's doc. To keep such a row's wording, save it as a declared override in the package's paired customization package.
