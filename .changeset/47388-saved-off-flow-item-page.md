---
"@object-ui/app-shell": patch
---

fix(app-shell): saving a switched-off flow outside a package's designer no longer says it is live

A flow that belongs to no package, or one opened from a review link, is saved on the general item page. That page said "Saved, live now" for a flow that is switched off, and for every new flow made there, which starts switched off. It now says what the flow designer says: "Saved: Deposit approval (switched off; it runs once you switch it on)". When the save also raises findings of the authoring check, that message stands beside theirs. A flow that is on, and every other kind of item, read as before.

Clause-②: no
Metadata-protocol: none
