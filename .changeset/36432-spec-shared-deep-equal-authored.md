---
'@objectstack/spec': minor
---

feat(spec): export `deepEqualAuthored` from `@objectstack/spec/shared`

Clause-②: yes (widening)
Metadata-protocol: added

`deepEqualAuthored(a, b)` is the structural equality the stack composer and the ADR-0087 conversion layer already use to decide whether an author wrote the same declaration twice: keys set to `undefined` count as absent, callables compare by reference, and a value nested deeper than 32 levels compares as not equal. It is now exported from the `@objectstack/spec/shared` subpath, and `@objectstack/metadata` reads it when judging whether a top-level `objectExtensions` entry is a copy of a package body's, instead of carrying its own copy of the predicate.
