---
'@objectstack/spec': minor
'@objectstack/lint': minor
'@objectstack/rest': minor
'@objectstack/runtime': minor
---

fix(book)!: a public book reaches only the docs it owns, or names

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered book-public-reaches-own-docs-or-names -->

**BREAKING** narrowing of what a book with `audience: 'public'` claims (ADR-0046 §6.7). `BookSchema` is unchanged, and a stored book still loads.

- A public book's group rules (a name pattern, a tag include, a `...` rest) and a doc's own `group` placement reach only the docs owned as the book is owned: the book's own package's docs, or, for a book bound to no package, the docs bound to none. A group's `package` scope does not widen that. Any other doc enters a public book only where a group pins its exact name in `pages`. Books of every other audience read their rules and placements as before.
- A doc a public book stops carrying keeps the audience the other books that claim it give it: every signed-in member (`org`) when none does, that gate's holders when a gated book does. `resolveBookPlacement` lists each such doc in the new `unreached` field (with the group that named it and how), and the `GET /meta/book/:name/tree` read logs one warning per doc and environment, naming the environment, the book, the doc and the fix.
- New error `book-public-catch-all-include`: `os validate`, `os lint`, `os build` and the runtime save door refuse a public book whose group claims docs with `include: '*'` (any pattern made of `*` alone), as `book-gated-catch-all-include` already does for a gated book.

Fix: claim a public book's own pages by name (a namespace glob such as `include: 'acme_guide_*'`, a tag include or pinned `pages`), and pin the exact name of each doc of another package, or bound to no package, that the book means to carry, and keep `'...'` in that group's `pages` to keep the group's rule members (a group with `pages` keeps its rule members only through `'...'`). `os migrate meta --from 18` lists the entry `book-public-reaches-own-docs-or-names`.
