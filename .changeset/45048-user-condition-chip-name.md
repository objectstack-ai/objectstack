---
'@object-ui/plugin-list': patch
---

Clause-②: no
Metadata-protocol: none

A list's condition chip names the person when the filtered `user` field names no
`reference`. The chip printed the person's raw id, because the list handed on the
target as written and a `user` field may leave it out. `conditionCandidatesOf`
now reads the target from the spec's own rule, as the value picker and forms do:
a `user` field points at `sys_user`. An app that added `reference: 'sys_user'`
to get the name can leave it or drop it.
