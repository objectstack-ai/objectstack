---
'@object-ui/app-shell': patch
---

fix(app-shell): a copy of a sharing rule or a webhook keeps its limit to a company

Clause-②: no
Metadata-protocol: none

A sharing rule by position can share each record only with the people whose post covers the record's company. Clone on an app's sharing rule, and Duplicate on one of the organization's own, left this option out without a word, so the copy shared with more people than its original. Both keep it now.

Duplicate on a webhook that is limited to one company did the same while the form did not show the company, for example when the organization has only one: the copy sent the changes of every record. It names the same company now.

This replaces, in this release's note on `sharedWith.withinRecordCompany`, the words "Until then its clone dialog drops the option without a word, so a clone made there shares with more people than its original."
