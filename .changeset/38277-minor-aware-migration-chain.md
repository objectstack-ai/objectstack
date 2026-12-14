---
'@objectstack/spec': patch
---

feat(spec): the migration chain can start from a minor release

Clause-②: yes (widening)
Metadata-protocol: none

`composeMigrationChain` and `applyMetaMigrations` (`@objectstack/spec/migrations`) now also accept a from-version that names a minor, `{ major, minor, patch? }`, besides a bare major. Given `18.2`, the chain replays step 18 cut to what an app on 18.2 could still owe, then every later step as before: the upgrade notes of step 18 that first shipped after 18.2.0, and the step-18 rewrites whose `retiredAfter` is 18.2.0 or later. Before, the chain could only start at a major, so an app on 18.0–18.5 that ran it from 18 never saw the notes added in later 18.x releases.

A bare major keeps its exact result: step N is skipped and the chain starts at N+1, as before. The new `countMinorReplay(from)` returns how many notes and rewrites of step N a from-version replays; with `{ major: N, minor: 0 }` it is what a bare `--from N` may have missed. `MigrationChainResult.fromVersion` is set only when a from-version was given. A from-version part that is not a non-negative integer throws a `RangeError`.

The release each note first shipped in is not authored. It is read off the published `@objectstack/spec` tarballs, checked against their integrity and, where the release tag carries per-entry files (17.0.0 on), against the tag, into a committed census (`src/migrations/first-shipped.census.json`, written by `scripts/build-first-shipped-census.ts`). A note the newest censused release does not carry counts as unreleased and is replayed for every minor, so a census that trails the published line shows more notes, never fewer. `os migrate meta --from` is unchanged by this change.
