---
'@objectstack/rest': patch
'@objectstack/runtime': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(book): the package on a book's tree read picks the book, and no longer narrows its docs

Clause-②: no
Metadata-protocol: none

`GET /meta/book/:name/tree?package=P` read both the books and the docs of `P` alone, so a group that takes another package's docs (its `package` key, or a pinned page of another package) came back empty. The package now only picks which package's book of that name is read: the tree of one book is the same with and without it, on `RestServer` and on the runtime dispatcher. A group that names no package still takes the docs of the book's own package.

- Who may read an entry is judged by every book of the environment on both addresses, as `GET /meta/doc/:name` judges it.
- A group that matches no doc is served empty to a signed-in reader who may read every entry of the book, also where some other book is gated. Before, one gated book anywhere left every empty group out of the tree.
- The `[REST] … is not in public book …` warning no longer names a doc whose own `group` places it in a book of its own package that shares the group key.
- Studio's book page lists the docs of such a group, and no longer says that they are not listed there.
