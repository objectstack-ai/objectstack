---
'@object-ui/app-shell': patch
---

fix(studio): a list page's columns, sort, filters and buttons offer its source object's fields and actions

Clause-②: no
Metadata-protocol: none

In Studio, a List / Interface page with a source object now offers that object's fields in the column, sort, base-filter and user-filter editors, and that object's actions in the toolbar-button editor. Picking another source object changes what they offer. The Source row lists the objects by label instead of asking for a typed name.

Before, those editors read "No object bound" and stayed disabled whatever the source was, so a list page could only be configured by writing its JSON. With no source object they still say to bind one first, and when the object cannot be loaded they say so. No metadata changed. Nothing to migrate.
