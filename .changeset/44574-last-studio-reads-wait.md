---
'@object-ui/app-shell': patch
'@object-ui/data-objectstack': patch
---

fix(ui): package menus, access explanations and email previews wait while the system wakes up

Clause-②: no
Metadata-protocol: none

While a system woke up, a few places of Studio and Setup still failed at the first answer: the package menu and the confirmations of disabling and deleting a package, the details in the changes panel and the notes on a flow about to be published, the explanation of a person's access, and the preview of an email template. They now wait for up to 60 seconds, as the rest of Studio does.

Disabling, deleting or reverting a package is still sent once.
