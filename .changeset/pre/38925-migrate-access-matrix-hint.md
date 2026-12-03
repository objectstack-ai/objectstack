---
'@objectstack/cli': patch
---

fix(cli): `os migrate meta` names the committed access matrix's drift and the `os build` step that clears it

Clause-②: no
Metadata-protocol: none

An app that commits `access-matrix.json` next to its config gets the access-matrix gate from `os build`: a matrix that differs from the snapshot fails the build with "Access matrix drift" until `os build --update-access-matrix` rewrites it. A migration edit can move that matrix. The protocol-19 hop writes `viewAllFields: true` beside every View All and Modify All entry, so an 18.x app with such a grant followed `os migrate meta --from 18 --write` and then stopped on a gate nothing in the migration had named.

`os migrate meta` (authored-source mode) now computes the migrated stack's access matrix with the same `buildAccessMatrix` / `diffAccessMatrix` that `os build` uses, against the same file. When they differ, the report lists every change in `os build`'s own words and prints the next step: `os build --update-access-matrix`, then review and commit the matrix diff. The lead sentence says which sources it is about. On a dry run the edits would move the matrix. After `--write`, the written sources now differ. When `--write` left a change unwritten, the drift is the migrated stack's and the step waits for that change. `--json` adds `accessMatrixDrift` (`path`, `changes`, `next`) only when there is drift. Every other key is unchanged.

The migration never writes `access-matrix.json` itself. Under ADR-0090 D7 the snapshot's diff is the human review of a capability change, so the command names the drift and leaves the rewrite to `os build --update-access-matrix`. With no `access-matrix.json` it prints nothing, because the build does not gate on it either. The exit code is unchanged.
