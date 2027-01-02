---
'@object-ui/app-shell': patch
---

fix(studio): the merge at Save loads its rules and its dialog through files of its own package

Clause-②: no
Metadata-protocol: none

A test that only imports this code and is changed no longer has to load both packages at its top. The app loads the same code at the same moments as before.
