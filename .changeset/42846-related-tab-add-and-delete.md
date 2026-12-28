---
"@object-ui/plugin-detail": patch
---

A related tab offers what it can do, and says what a delete does.

- **No "Add" that can only open an empty list.** On a tab whose child names its parent through a required lookup, "Add" opened a list of children without a parent, and no such child can be saved. The tab now offers New there. A lookup that is optional, required by a condition, or required only where it is shown keeps "Add". An `add` that the page declares is unchanged.
- **The bulk delete question no longer says that the delete cannot be undone** when the rows can go to the recycle bin. It asks the same question as the object's own list. Rows of a platform object, which never go to the recycle bin, keep the sentence.

Clause-②: no
Metadata-protocol: none
