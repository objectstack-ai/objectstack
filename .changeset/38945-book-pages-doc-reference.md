---
'@objectstack/spec': patch
'@objectstack/metadata-protocol': patch
---

fix(metadata): a book group's `pages` is read as doc references, so a doc's "Used by" lists the book and a namespace copy renames the book's doc pins

Clause-②: no
Metadata-protocol: none

`BookGroupSchema.pages` lists doc names, but the reference index derives its sites from property names and `pages` spells the plural of the `page` type, so it filed `book.pages` under target `page`. A doc's references answer (`GET /api/v1/meta/doc/:name/references`) missed every book that pins it, and a package copy under a new namespace left the copied book pointing at the source's docs.

The spec now declares the binding at the producer, `.meta({ xReference: 'doc' })` on a group's `pages`, and the derivation in `@objectstack/metadata-protocol` reads that marker in place of the naming rule. A translation's `pages` keys still name pages; since `pages` now names two types, the namespace copy resolves it by the copied item's own type. What a book accepts is unchanged.
