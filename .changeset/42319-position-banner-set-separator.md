---
'@object-ui/app-shell': patch
---

fix(app-shell): a position's adjustment banner separates the permission set names it lists

Clause-②: no — UI text join only
Metadata-protocol: none

On Setup → Positions → a position's Permission sets tab, the banner that compares an adjusted app position with the app's default listed two or more added (or removed) permission sets with nothing between their names, for example “Showcase Auditor”“Showcase Operations”. The names are now separated with the same list separator the save dialog uses (`, ` in English, `、` in Chinese). A banner that lists one set reads as before.
