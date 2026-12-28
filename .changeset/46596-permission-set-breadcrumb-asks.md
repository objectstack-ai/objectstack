---
'@object-ui/app-shell': patch
---

fix(ui): Studio asks before a permission set's or a position's breadcrumb drops unsaved changes

Clause-②: no
Metadata-protocol: none

An administrator who changed a permission set or a position in Studio and pressed the "Permission sets" or "Positions" breadcrumb lost the change with no question. The menu and the previous and next arrows did ask. The breadcrumb now asks the same question, once, and Cancel keeps the change. The page's own tabs still ask nothing and keep it.

The console's check for unsaved changes let every link through that stays on the same path. These two pages name the open item in the address's query, so it now also reads the query where the page says so. Every other page behaves as before.
