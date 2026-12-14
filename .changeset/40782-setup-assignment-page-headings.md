---
'@object-ui/i18n': patch
'@object-ui/app-shell': patch
---

fix(setup): the two Setup assignment pages are headed with the names of the entries that open them

Clause-②: no
Metadata-protocol: none

Setup's Position Members and Permission Set Grants entries were renamed in #39204, but their pages still read "Position holders" and "Permission set assignment" in English and in eight other languages. The page headings (`setupAssignments.positionsTitle` / `setsTitle`), their English defaults and the component registry labels now carry the entry names; each non-Chinese pack takes its own translation of the entry label. Chinese already matched and is unchanged. The section that lists who holds one position, on that position's own page, keeps its heading.
