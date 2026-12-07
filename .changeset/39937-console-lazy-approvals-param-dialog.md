---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

perf(app-shell): the approval panels and the action parameters dialog load when first used, not with the console

Clause-②: no
Metadata-protocol: none

Who sees it: everyone opening the console, on every first page load.

- **Before:** the record page's Approvals panel (`record:approvals`), an approval request's decision panel (`record:approval_decision`) and the dialog that asks an action for its parameters were all part of the console's first download, although none of them is on screen until a record page shows one or an action asks.
- **Now:** both panels stay registered under the same types with the same metadata, and each loads on the first node that draws it; the parameters dialog loads right after the frame draws. Measured on one build: the first load drops by 17,101 gzipped bytes (1,876,999 to 1,859,898). What each panel and the dialog show and do is unchanged; a panel's first draw waits for its module.
