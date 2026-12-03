---
'@objectstack/spec': patch
---

docs(spec): `documentBy` TSDoc names where a code-registered or packaged source is judged

Clause-②: no
Metadata-protocol: none

The TSDoc of `source.documentBy` said a source registered in code or installed with a package "does not judge it yet" by the parent-link rule. For a packaged source that is no longer true: `os validate` and the publish gate judge it (`knowledge-source-document-by-not-parent-link`), and the sentence now says so. A source registered in code is in no stack collection, so neither judges it, and the sentence says that too. TSDoc only: no schema, `.describe()` or generated output change.
