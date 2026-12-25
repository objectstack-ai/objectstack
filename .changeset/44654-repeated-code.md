---
'@objectstack/cli': patch
---

feat(cli): `os lint` reports code that is copied from file to file

Clause-②: yes
Metadata-protocol: none

`os lint` has a new suggestion, `repeated-code`: five or more equal lines inside function bodies that are in two or more places of the app's `src/` are one finding with its places. The console lists the ten largest blocks and counts the others; `--json` lists all of them, each with `places`. Comments, layout, imports, tests and definitions do not count. It is a suggestion, so it never fails a run, also not under `--strict`. Write the lines once as a function in `src/logic/` and import it in each place.
