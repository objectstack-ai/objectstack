---
'@objectstack/spec': patch
---

fix(spec): a doc's audience is judged by the books of its own package

Clause-②: no
Metadata-protocol: none

A doc's effective audience is now judged by its own books: the books of the package that ships it, and the environment's own books (bound to no package). Wherever one of those books claims the doc, a book of another package no longer counts toward its audience. Where none does, a book of another package may still gate the doc, but never makes it `public`: that claim reads as `org`, the default the doc already has.

A book may still place another package's doc in its tree (a cross-package group, a pinned page, an explicit `doc.group`). That entry is listed and read by the doc's own audience. Every docs door that judges audience reads it this way: the `/meta/doc` list and by-name read, the book tree, the app-nav `doc` entries, and the MCP package-doc tools.
