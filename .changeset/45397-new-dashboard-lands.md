---
'@object-ui/app-shell': patch
---

New on a Studio dashboard list opens the app on its first page, behind the "Add menu item" picker

Before, the page behind the picker kept its loading skeleton and, after ten seconds, said "Still
loading" for good, also once the picker was closed. The app's root redirected to its first page, and
the shell then put the address back on the root when it cleared the visit's request to enter the
design mode; the root redirects once, so nothing drew after that. The shell now clears the request
before the root redirects.

Clause-②: no
Metadata-protocol: none
