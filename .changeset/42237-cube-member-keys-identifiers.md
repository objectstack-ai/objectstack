---
'@objectstack/spec': minor
---

fix(spec)!: cube dimension and measure keys are identifiers

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered cube-member-key-identifier-required -->

A cube member's record key is its name: it is published by the analytics API, queried as `<cube>.<key>`, and written as a name in the statements the analytics strategies generate. `CubeSchema` took any string as a key of its `measures` and `dimensions` records. This change hardens dimension names in generated statements at the contract: from this release, a cube dimension key and a cube measure key must be an identifier, that is letters, digits and underscores, not starting with a digit (`region`, `ownerRegion`, `_sum`).

Any other key is refused at every door that parses a cube: `defineCube`, `defineStack`, `os validate`, `os build` and the `analytics_cube` metadata write door. The refusal is one `invalid_key` issue at the key (`measures.KEY` or `dimensions.KEY`) reading "A cube measure key must be an identifier: letters, digits and underscores, not starting with a digit." or the same sentence for a dimension. The published JSON Schema carries the rule as `propertyNames.pattern` on both records. Identifier keys, camelCase and leading-underscore ones included, parse as before.

A dotted key is refused like any other key that is not an identifier.

Already-published artifacts: the rule is not one of the at-rest tolerated rules, so it is also applied at load. Once a host carries this release, an already-published or installed artifact whose cube declares a measure or dimension key that is not an identifier is refused at load: the artifact door answers `INVALID_ARTIFACT_PACKAGE_ENTRY` (422) for that package entry, naming `analyticsCubes.N.measures.KEY` or `analyticsCubes.N.dimensions.KEY`, and the whole artifact does not load: every package in it, not only the one that declares the cube, stops loading until the artifact is republished with identifier keys. Nothing is converted or rewritten: the key is the member's public name, so a rename is the author's call.

Fix: rename each such key to an identifier, then rename the member wherever it is named (queries, dashboard and report bindings, translation keys). For an artifact that is already published or installed, republish the package with identifier keys before you move the host to this release. A dimension over a related field keeps its path in `sql` under a flat key: `owner_region` with `sql: 'owner.region'`, the shape a compiled dataset dimension already has.
