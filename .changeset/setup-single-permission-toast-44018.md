---
"@object-ui/app-shell": patch
---

fix(app-shell): adding or removing a single permission on a position shows no advice written for the author of a permission set.

「添加权限」 on Setup's position page keeps the added permissions in a helper permission set. The authoring check judges that set alone, and its English advice, with machine names, was shown under the success message. A finding of the check is now shown there only when it carries a sentence for the person who saved. Every other save, the permission set editor included, shows its findings as before.

Clause-②: no
Metadata-protocol: none
