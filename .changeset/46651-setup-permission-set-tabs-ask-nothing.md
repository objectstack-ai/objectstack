---
'@object-ui/app-shell': patch
---

fix(app-shell): a permission set's tabs in Setup ask no question about unsaved changes under `/_console`

Clause-②: no
Metadata-protocol: none

An administrator who changed a permission set in Setup and opened another tab of the same set was asked "You have unsaved changes. Leave and discard them?" when a server served the Console under `/_console`. The question was false: the change is kept from tab to tab. The page now reads its own address as a link carries it, with that prefix, so its tabs ask nothing. Leaving the set still asks.
