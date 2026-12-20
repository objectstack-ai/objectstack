// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { SemanticMigration } from '../../types.js';

// An accept-set narrowing of the cube schema with no conversion: a key of a
// cube's `measures` or `dimensions` record must be an identifier. The key IS the
// member's name, so renaming it changes the name every query, dataset, dashboard
// and translation uses for that member; only the author knows those references,
// and a rewrite on their behalf would silently re-target them.
export const entry: SemanticMigration = {
  id: 'cube-member-key-identifier-required',
  surface: 'analyticsCubes[].measures and analyticsCubes[].dimensions (data.CubeSchema) — a record key that '
    + 'is not an identifier, e.g. a key with a space or a hyphen in it, a key starting with a digit, or a '
    + 'dotted key',
  replacement: 'An identifier key: letters, digits and underscores, not starting with a digit (`region`, '
    + '`ownerRegion`, `_sum`). A dimension over a related field keeps its path in `sql` under a flat key '
    + '(`owner_region` with `sql: \'owner.region\'`), the shape a compiled dataset dimension already has. Then rename '
    + 'the member everywhere it is named: queries (`<cube>.<key>`), dashboard and report bindings, and '
    + 'translation keys.',
  reason:
    'A cube member\'s record key is its name: it is published by the analytics API and queried as '
    + '`<cube>.<key>`, and the analytics strategies write it as a name in the statements they generate. '
    + 'The schema took any string as a key. `CubeSchema` now admits an identifier only, the bare identifier '
    + 'a cube member\'s column path is built from, and refuses any other key at every door '
    + 'that parses a cube: `defineCube`, `defineStack`, `os validate`, `os build` and the `analytics_cube` '
    + 'metadata write door, with one issue at the key naming the rule. The published JSON Schema carries the '
    + 'rule as `propertyNames.pattern`. A dotted key is refused like any other key that is not an identifier. '
    + 'The rule is not one of the at-rest tolerated rules, so it also applies at load: once a host carries '
    + 'this release, an already-published or installed artifact whose cube declares a measure or dimension '
    + 'key that is not an identifier is refused at load with `INVALID_ARTIFACT_PACKAGE_ENTRY` (422) at '
    + '`analyticsCubes.N.measures.KEY` or `analyticsCubes.N.dimensions.KEY`, and the whole artifact does not '
    + 'load. Not convertible: the key is the member\'s public name, so a rename is the author\'s call; '
    + 'republish such a package with identifier keys before the host moves to this release.',
  acceptanceCriteria:
    'Every analytics cube parses without an `invalid_key` issue at `measures.KEY` or `dimensions.KEY` '
    + 'reading "A cube measure key must be an identifier: letters, digits and underscores, not starting with '
    + 'a digit." (or the dimension sentence), and every query, dashboard, report and translation key that '
    + 'named a renamed member names the new key; every package already published or installed with such a '
    + 'key is republished with identifier keys before the host moves to this release, since until then its '
    + 'artifact is refused at load with `INVALID_ARTIFACT_PACKAGE_ENTRY`. Identifier keys, camelCase and '
    + 'leading-underscore ones '
    + 'included, parse byte-identically to before. Measured before the change: no cube authored in this '
    + 'repository\'s examples, docs, skills or package source, and none in HotCRM, uses a key that is not an '
    + 'identifier; deployed metadata was not measured.',
  relevantWhen: { kind: 'stack-declares', keys: ['analyticsCubes'] },
};
