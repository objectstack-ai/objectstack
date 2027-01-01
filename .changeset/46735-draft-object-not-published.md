---
'@objectstack/lint': patch
---

fix(lint): a refusal for a view, page or form on a draft object says the object is not published

Clause-②: no
Metadata-protocol: none

When a list view, a page or a form is published on an object that is still a draft, the refusal said that no "saved object" has the name, or that the object "exists nowhere in this deployment". It now says that the name "is not a published object of this deployment" and that "a draft does not count", and the fix line says to publish the object first or together with it. The `os explain` texts of `list-view-object-unknown`, `page-object-unknown` and `form-object-unknown` say the same. What is refused does not change.
