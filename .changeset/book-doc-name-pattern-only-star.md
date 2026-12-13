---
'@objectstack/spec': patch
'@objectstack/lint': patch
---

fix(book): a doc-name pattern matches only what its `*` wildcards spell

A book group's `include` pattern treats `*` as its only wildcard, as the book docs state;
every other character is read literally, so no pattern fails to resolve. The
`book-gated-catch-all-include` rule refuses exactly the patterns that match every doc name.

Clause-②: no
Metadata-protocol: none
