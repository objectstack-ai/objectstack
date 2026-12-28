---
'@object-ui/app-shell': patch
---

fix(app-shell): a copy of a sharing rule still shares each record only within its company

Clause-②: no
Metadata-protocol: none

A sharing rule by position can share each record only with the people whose post covers the record's company. Clone on an app's sharing rule, and Duplicate on one of the organization's own, left this option out without a word, so the copy shared with more people than its original. Both keep it now.
