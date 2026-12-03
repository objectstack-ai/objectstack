---
'@objectstack/spec': patch
---

docs(spec): `documentBy` TSDoc names where a code-registered or packaged source is judged

Clause-②: no
Metadata-protocol: none

The TSDoc of `source.documentBy` said a source registered in code or installed with a package "does not judge it yet" by the parent-link rule. `os validate` and the publish gate now judge it (`knowledge-source-document-by-not-parent-link`), and the sentence says so. TSDoc only: no schema, `.describe()` or generated output change.
