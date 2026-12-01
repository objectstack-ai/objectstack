---
'@objectstack/service-knowledge': patch
---

fix(service-knowledge): the splitter matches each document line in time linear in its length

Clause-②: no
Metadata-protocol: none

The knowledge splitter reads every line of a document to find Markdown headings and table separator rows. It now does so in time linear in the line's length, so a document with a very long line splits as quickly as any other document of its size.

Every passage is unchanged: a heading reads to the same level and text, and a table row is a separator row in exactly the same cases as before. `SPLIT_ALGORITHM_VERSION_BY_STRATEGY` does not move, and no index needs rebuilding.
