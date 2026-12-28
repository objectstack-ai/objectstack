---
'@objectstack/lint': patch
---

fix(lint): `os explain rls-predicate-unknown-field` no longer promises a log line that a running server may never write

Clause-②: no
Metadata-protocol: none

The text said that a row-level policy naming a missing column leaves one WARN line in the server log. For a predicate that starts with `field ==` or `field in`, a read logs nothing, and no shape is logged while another policy for the object compiles. The text now says that the signal is the error at `os validate` and `os build`. `os explain rls-predicate-unknown-user-variable` made the same promise, and now says that its line is written only when no other policy compiles.

No rule, severity or runtime behaviour changes.
