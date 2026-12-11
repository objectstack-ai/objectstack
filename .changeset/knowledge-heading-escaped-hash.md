---
'@objectstack/service-knowledge': patch
---

Clause-②: no
Metadata-protocol: none

A knowledge source split by the `markdown` strategy now reads a heading ending in an escaped `#` the way Markdown does: `## C \#` gives the heading path `C #`, where it gave `C \`. A run of `#` at the end of a heading closes it only after a space or tab, as in CommonMark: `# C#` gives `C#` and `# x###` gives `x###`, where they gave `C` and `x`, while `# x ###` still gives `x`. Backslash escapes in heading text resolve as in CommonMark (`\*`, `\_`, `\#` and other ASCII punctuation lose their backslash; inside a code span the backslash stays). The `markdown` split algorithm version moves to 3, so every index of a source that splits by `markdown` is rebuilt once under a new fingerprint.
