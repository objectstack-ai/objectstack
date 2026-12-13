---
'@objectstack/spec': patch
'@objectstack/rest': patch
---

fix(spec): a doc's readers are decided by its governing books; a book that lists a doc it does not govern never opens it

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: registered doc-audience-decided-by-governing-books -->

Who sees it: a reader of package documentation (`/meta/doc`, `/meta/doc/NAME`, `/meta/book/NAME/tree`, an app's `doc` and `book` navigation entries, and the MCP package-doc tools) in an environment where a book lists a doc it does not govern: a book that gathers another package's pages (a cross-package group, a pinned page), a page that files itself into another package's manual (by explicit `doc.group`, or a page bound to no package that a package manual's name or tag rule picks up), and a paired customization package's new book or new page against its base, in both directions.

**BREAKING** for a doc listed by a book that does not govern it: that book no longer decides who reads it (ADR-0046 §6.7).

- A doc's readers are decided by its governing books: the books of the package that ships it and the environment's own books (bound to no package). Wherever one of those books claims the doc, any other book that lists it no longer counts toward its audience.
- Where none of its governing books claims the doc, another book may still restrict it, but never opens it: its claim reads as `org`, the default the doc already has. A page bound to no package and claimed by no environment book therefore reads as `org` under a package's `public` manual.
- A `'public'` book's exact-name pin of a doc it does not govern lists the doc in the book's tree and does not publish it: anonymous readers are refused it, and signed-in members read it as its governing books say. This replaces the pin as the way to publish another package's page, or a page bound to no package, that the public-book reach change in this release describes.
- Placement is unchanged: a book may still place another package's doc in its tree. That entry is listed and read by the doc's own audience. Every docs door reads it this way.
- The `GET /meta/book/:name/tree` read logs one warning per environment, book and doc for each page a `'public'` book lists but does not open to anonymous readers, and each page an `'org'` book lists but does not open to every member, naming the three routes below.
- A name's audience is the union over every reading of its docs, whatever order a book's groups place them in.

Migration, FROM → TO: FROM a book deciding who reads a doc it does not govern (another package's page, or a page bound to no package; a public book's exact-name pin included) → TO claiming the page with that audience from a book of its own package; for a page bound to no package, moving it into a package you own (Studio's package menu) and claiming it from that package's book; for a page of a package you customize, declaring an override of that package's book in its customization package. A declared override is served as the base package's own item. `os migrate meta --from 18` lists the entry `doc-audience-decided-by-governing-books`.
