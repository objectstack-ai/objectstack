---
'@objectstack/spec': minor
'@objectstack/metadata-protocol': patch
'@objectstack/runtime': patch
---

feat(discovery): `capabilities.hierarchyScopes` says whether the hierarchy record-scope depths are enforced, and the permission-set adjustment door refuses one this runtime cannot enforce

Clause-②: yes
Metadata-protocol: added

Discovery carries one more capability, `hierarchyScopes`, on both producers (`GET /api/v1/discovery` and `GET /.well-known/objectstack`). It is `true` exactly when a hierarchy scope resolver is mounted (a service under `hierarchy-scope-resolver`, which the enterprise `hierarchy-security` capability registers), so the record-scope depths `unit`, `unit_and_below` and `own_and_reports` are enforced. Without one such a grant is enforced as `own` (owner-only). Both producers read it from the metadata protocol's `hierarchyResolverMounted()`, the predicate the publish gate already refuses an unenforceable hierarchy scope with, now public on `ObjectStackProtocolImplementation`. A producer that cannot ask it answers `false`. `WELL_KNOWN_CAPABILITY_KEYS` lists the key, and the SDK's `client.capabilities` carries it as a boolean.

`PUT /security/permission-sets/:name/adjustment` now refuses, on a save and on a dry run, a cell the request changes to a hierarchy depth when that predicate does not answer `true`: `400 VALIDATION_ERROR`, `details.reason: 'hierarchy_scope_unenforced'`, `details.path` naming the cell, with the publish gate's sentence and nothing stored. Before, such a cell was stored and enforced owner-only. Only the cells the request changes are judged: a hierarchy depth the app's own set ships, sent back as it is, still saves, and restoring every cell is never refused.

`@objectstack/metadata-protocol` also exports `hierarchyScopeUnenforcedSentence`, `HIERARCHY_SCOPE_CAPABILITY_REQUIRED` and `HIERARCHY_SCOPE_RESOLVER_SERVICE`, so a door outside the package refuses with the gate's words.

To act on it: a client that offers record-scope depths offers the three hierarchy ones only when `capabilities.hierarchyScopes` reads `true`, and reads an absent key as `false`.
