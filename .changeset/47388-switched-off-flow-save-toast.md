---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): saving a switched-off flow no longer says it is live

Clause-②: no
Metadata-protocol: none

- Saving a flow that is switched off showed "Saved, live now", while nothing of the flow ran. The message now says the flow is saved, is switched off, and runs once you switch it on.
- Saving a flow that is switched on, or any other item, reads as before.
