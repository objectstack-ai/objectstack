---
"@object-ui/app-shell": patch
---

Clause-②: no
Metadata-protocol: none

Studio's left menu no longer draws a type as empty while the open package holds a pending, never-published draft of it. The menu counts published items only, so after creating a draft permission set or position its row still read "None yet" and was dimmed, and an author could think the draft was gone. A type the package's pending-drafts ledger lists is now drawn as any type that holds items: not dimmed, no "None yet" hint, and no "0" beside it. Discarding the draft makes it empty again. Published counts are unchanged, and the cross-package menu is unaffected.
