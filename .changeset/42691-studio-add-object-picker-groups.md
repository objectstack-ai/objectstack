---
'@object-ui/app-shell': patch
---

fix(studio): a permission set's "Add object" picker groups the package's objects first, and its hint says what it lists

Clause-②: no
Metadata-protocol: none

In Studio, on a package's permission set, the "Add object" picker now lists the objects in three groups: this package's own objects, then the objects of the packages it depends on, then the platform's system objects and objects no package owns. System objects stay pickable. The line beside the button now says that order, instead of claiming that only the package's and its dependencies' objects can be added.

Before, the picker was one flat list in served order, so a builder scanned past the platform's system objects to find their own. It also offered objects of packages the set's package does not depend on: the page read each object's owning package from a list that no longer carried it, so the closure narrowing admitted every object. Those objects are no longer offered. Setup's permission-set editor is unchanged: it passes no grouping and keeps one flat list. The shared editor's tab gains an optional `groupObject` property. No metadata changed. Nothing to migrate.
