---
'@object-ui/app-shell': patch
---

fix(app-shell): Ask AI no longer covers the buttons of three Setup pages

Clause-②: no
Metadata-protocol: none

On Setup's Access Overview, the floating Ask AI button sat on top of "Check if someone can access". A position's page and a permission set's page had the same overlap by 2 px. With AI on, the three pages now draw help and Ask AI in their own header, beside their buttons. With AI off, the pages do not change.
