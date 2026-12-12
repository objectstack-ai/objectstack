---
'@objectstack/spec': patch
---

fix(spec): a doc's audience is judged by the books of its own package

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes and no export is removed or retyped; what narrows is which books count toward a doc's audience, and the fix an author applies is a choice of which book claims the doc, which no conversion can make -->

Who sees it: a reader of package documentation (`/meta/doc`, `/meta/doc/NAME`, `/meta/book/NAME/tree`, an app's `doc` and `book` navigation entries, and the MCP package-doc tools) in an environment where a book reaches a doc that is not its own: a book that gathers another package's pages (a cross-package group, a pinned page), a page that files itself into another package's manual (by explicit `doc.group`, or a page bound to no package that a package manual's name or tag rule picks up), and a paired customization package's new book or new page against its base, in both directions.

**BREAKING** for a doc reached by a book of another package: that book no longer decides who reads it (ADR-0046 §6.7).

- A doc's effective audience is judged by its own books: the books of the package that ships it and the environment's own books (bound to no package). Wherever one of those books claims the doc, a book of another package no longer counts toward its audience.
- Where none of its own books claims the doc, a book of another package may still gate it, but never makes it `public`: that claim reads as `org`, the default the doc already has. A page bound to no package and claimed by no environment book therefore reads as `org` under a package's `public` manual.
- Placement is unchanged: a book may still place another package's doc in its tree. That entry is listed and read by the doc's own audience. Every docs door reads it this way.
- A name's audience is the union over every reading of its docs, whatever order a book's groups place them in.

Migration, FROM → TO: FROM a book of one package deciding who reads another package's doc (or a page bound to no package) → TO claiming the page from a book of its own package, or from an environment book. To change a package manual's audience, declare the override of that package's own book; a declared override is served as the base package's own item.
