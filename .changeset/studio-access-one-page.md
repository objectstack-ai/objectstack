---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): Studio saves a permission set or position as a draft from every door

Clause-②: yes (widening)
Metadata-protocol: none

A permission set or a position opened from **All types** in Studio took effect for its holders the moment it was saved, while the same item opened from the **Access** menu was saved as a draft. Both now open the item's **Access** page: **Save** writes a draft, and nobody's access changes until the package is published. A new one from either place is a draft too: **New** pressed where no package is chosen asks which package it goes into first.

- An object that is not published yet can be added to a permission set, marked **Unpublished**, so a new package can be secured before its first publish.
- An item no package holds has nothing to publish it with, so it keeps the editor it had and still takes effect on save. The page now says so before you save.
- A person who may not change the item sees no **Save** on the Access page either.
- The switch that turns a set or position on or off on this system stays on the item's page at the addresses that name the environment scope.
- Each object on the **Object permissions** tab shows its default sharing under its name.
- The **Delegated admin** tab says what a delegate needs beside the scope.
- A permission set or position held by a package's editable copy opens on that copy. It used to open on the original package, which said it had no such item, so a copy made with **New similar** could not be reached.

Setup keeps saving at once.
