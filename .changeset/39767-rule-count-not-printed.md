---
'@objectstack/cli': patch
---

fix(cli): `os validate`, `os build`, `os verify` and `os init` no longer print how many author-time rules ran

Clause-②: no
Metadata-protocol: none

The step line reads `Running author-time rules...`, the pass line of `os verify` reads `Author-time rules passed`, and `os init` ends with `Scaffold validated (namespace: …; author-time rules passed)`. The number changed with every rule a release added and said nothing about the app. Exit codes, findings and `--json` output are unchanged, and `Running author-time rules per package (N)...`, which counts the app's own packages, stays.
