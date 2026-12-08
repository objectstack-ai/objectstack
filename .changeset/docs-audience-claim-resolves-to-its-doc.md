---
'@objectstack/spec': patch
'@objectstack/rest': patch
---

fix(docs): a book's audience claim reaches only the doc it resolves to

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes and no export is removed or retyped; what narrows is which doc a book's audience reaches where two docs share a name, and there is nothing for an author to rewrite -->

Who sees it: a reader of package documentation (`/meta/doc`, `/meta/doc/NAME`, `/meta/book/NAME/tree`, and an app's `doc` navigation entries) in an environment where two docs share a name: a package's doc and the environment's own, or two packages' docs.

**BREAKING** for a doc that shares its name with another doc: its effective audience is now its own (ADR-0046 §6.7).

- A doc's effective audience is the union over the books that claim THAT doc, its owning package and its name. A package book's claim reaches that package's doc; the environment's own doc of the same name keeps `org` unless an environment book claims it, and keeps its own book's gate when one does. No doc's verdict admits a caller that the union over every doc of its name refuses.
- A book resolves each name it places to one doc: the doc of the group's package scope, else the doc bound to no package, else the last listed. A pinned page, an `include` rule and a `...` rest resolve the same way, so the book's tree lists the doc its audience claims. A book claims exactly the docs its tree places outside every group keyed `uncategorized`, for every book, two groups sharing a key included.
- A book's tree lists an entry, and a book's page counts for an app's `book` navigation entry, only where the caller may read the doc the book resolved it to, judged as that doc's own read judges it, also where the book places that doc without claiming it (a group keyed `uncategorized`, the implicit per-package book).
- A package's own doc reads exactly as its books say on every docs door: at its exact address (`?package=`), in the `/meta/doc` list however the list is narrowed (`?package=`, `?names=`), and wherever no other doc shares its name. A listed doc reads exactly as its by-name read.
- Beside exactly one package that holds the name, a package-less stored doc row is that package's leftover, not the environment's own doc: once the environment's reads settle, the bare address answers the package's doc under that package's audience.
- New in `@objectstack/spec/system`: `resolveDocAudienceReader(books, docs, caller)` (with the `DocAudienceReader` and `DocIdentity` types), the one per-doc verdict every docs door asks: `doc(identity)` for a doc a read serves, a tree entry or a book's page, `address(name)` for a name with no package, `name(name)` for the union over every doc of a name, the cap on both; and `resolveBookPlacement(book, docs, bookPackage?, books?)` (with the `BookPlacement` type), `resolveBookTree`'s tree with the doc each entry stands for and the pages the book claims. `resolveDocAudiences` keeps its name-keyed answer: the names each book claims are unchanged, and a group keyed `uncategorized`, authored or synthetic, still claims nothing.
