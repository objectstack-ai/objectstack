---
"@objectstack/cli": patch
---

fix(cli): `os generate types` runs in a project of syncable packages that has no config

Clause-②: yes (widening)
Metadata-protocol: none

A project may hold syncable packages and no `objectstack.config.ts`. `os validate`, `os push` and `os pull` work there, and `os generate types` stopped with "No objectstack.config found". It now writes the types of the packages' objects, which the functions in `logic/` are checked against. A config named on the command line must still exist, and a project with neither stops as before.
