---
'@object-ui/app-shell': patch
---

refactor(app-shell): one declaration of the workbench's package id

Clause-②: no
Metadata-protocol: none

- **Internal:** the workbench's package id is now declared once, in the console's workbench identity module. The workbench home's 「My apps」 rail and the landing order read it from there instead of keeping their own copies; nothing a person sees changes.
