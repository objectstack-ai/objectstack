---
'@objectstack/service-knowledge': patch
---

Clause-②: no
Metadata-protocol: none

A knowledge source split by the `markdown` strategy now reads a heading ending in an escaped `#` the way Markdown does: `## C \#` gives the heading path `C #`, where it gave `C \`. Backslash escapes in heading text resolve as in CommonMark (`\*`, `\_`, `\#` and other ASCII punctuation lose their backslash; inside a code span the backslash stays). The `markdown` split algorithm version moves to 3, so every index of a source that splits by `markdown` is rebuilt once under a new fingerprint.
