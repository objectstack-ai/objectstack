---
"@objectstack/rest": patch
---

Clause-②: no
Metadata-protocol: none

A signed-in reader refused a book or a doc gated by `audience: { systemPermission }` (the Setup and Studio manuals ship gated this way) is now told the documentation "is limited to holders of a capability you do not have", instead of being told a permission set is missing; any of several permission sets can grant a capability, so the old text named the wrong remedy. A `{ permissionSet }` gate keeps its text, and a doc that both kinds of book claim, where either would open it, names both. Status and code are unchanged (`403 PERMISSION_DENIED`), and no text names the set or the capability itself.
