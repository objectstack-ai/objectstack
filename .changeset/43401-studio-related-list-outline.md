---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(ui): Studio's page editor sets whether a related list draws its own outline

Clause-②: no
Metadata-protocol: none

A related list draws a card of its own, so inside a page card a reader saw a card within a card. The key that drops it, `variant: 'bare'`, could be written only in source. The related list block in Studio's page editor now has an **Outline** field: with outline, no outline, or the default, which takes the key away. The page guide says when to use it and which places keep their own look.
