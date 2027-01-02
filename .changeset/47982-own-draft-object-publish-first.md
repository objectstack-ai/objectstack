---
'@objectstack/lint': patch
'@objectstack/metadata-protocol': patch
---

fix(lint): publishing only a page or a list view on a draft object of its own package says to publish the object

Clause-②: no
Metadata-protocol: none

When a page or a list view was published alone and its object was still a draft of the same package, the refusal said that the object is outside the package and to declare a dependency. It now says that the object "is not published yet: it is a draft of package …, and a draft does not count", and the fix line says to publish the object first or together with it. An object of another package keeps the old message. The `os explain` texts of `page-object-outside-closure` and `list-view-object-outside-closure` name the case. What is refused does not change.
