---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): on an installed package's shared picklist, the package notices name Add option instead of sending the admin to another package, and a read-only row table offers no Add row

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator in Studio on the page of a picklist that an installed (read-only) package owns.

- **The notices agree with Add option.** Where the page offers Add option (the list names its owning package and the customization door is open to the caller), the package banner, the Properties pane's read-only reason and the header badge's title now say that the list's own options stay as installed and that another value is added with Add option under Extensions, saved in this environment's customization package. They used to say "switch to or create a writable package", the route Add option replaced. Where the page offers no Add option, the old sentence stays.
- **No row write on a read-only table.** A read-only array-of-objects table in a metadata form (the Properties pane of a package-owned picklist, any item of a read-only package, any form before Edit) no longer draws Add row or Remove row; the rows themselves are still shown, read-only.
- `@object-ui/i18n` `studio` namespace (en, zh): new `engine.studio.pkg.picklistAddOptionHint` key.
