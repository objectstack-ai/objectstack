---
'@object-ui/components': patch
---

Clause-②: no
Metadata-protocol: none

A filter on a `user` field lists the people when the field names no
`reference`. The filter's value picker asked the server for an object named
`users`, was answered with a 404 and offered nobody, in the quick filter chips of
a list and in the advanced filter. It now reads the target from the spec's own
rule, as forms do: a `user` field points at `sys_user`. An app that added
`reference: 'sys_user'` to get around this can leave it or drop it.
