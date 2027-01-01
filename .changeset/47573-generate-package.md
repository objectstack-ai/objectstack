---
"@objectstack/cli": patch
---

feat(cli): `os generate package ID` starts a syncable package

Clause-②: yes (widening)
Metadata-protocol: none

`os generate package com.acme.leave --object request` writes `packages/com.acme.leave/`: a manifest with `syncable: true`, one object, its list view and an app that opens it. `os push` takes the package as it is. Without `--object` the object is named `item`. An id that is no package id, and an id or a namespace that the project has already, are refused, and nothing is written. Before this change the folder was written by hand.
