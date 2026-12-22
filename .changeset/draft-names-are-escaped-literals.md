---
'@objectstack/service-datasource': patch
---

fix(service-datasource): a generated object draft writes every name it reads as an escaped literal

Clause-②: no
Metadata-protocol: none

The `*.object.ts` that `os datasource introspect` and the object-draft doors generate now holds every value taken from the remote database, or from the caller, as data: a schema, table, column or type name is an escaped string literal, a field key that is not a plain identifier is quoted, and a name shown in a comment stays on that comment's line. Control characters, line and paragraph separators, bidirectional controls and lone surrogates are written as `\uXXXX`. A table whose name holds a quote now drafts to a file that compiles, and its `remoteName` is the table's own name.

A draft of a table with ordinary names is byte for byte what it was. Nothing an author can write changes, and no draft already committed needs regenerating.
