---
'@object-ui/app-shell': patch
---

fix(app-shell): a record discussion the row budget declines says the comments could not be loaded, not that there are none

Clause-②: no
Metadata-protocol: none

On a deployment with a row budget (`OS_DATA_QUERY_ROW_BUDGET`) and no page size, a record's discussion is read in one request, and a record with more comments than the budget is refused with `400 QUERY_ROW_BUDGET_EXCEEDED`. The discussion read recorded that refusal as an answered read with no rows, so the comment panel on the record page, the list page's comments and the phone comments page showed "No comments yet". The read now records a `declined` verdict, and those surfaces show the existing "We couldn't load the comments for this record." notice instead, with no Retry (it would send the same read), and the record header's comments icon names no count. Any other `400` on the read is unchanged. A reaction read the budget declines still leaves the comments shown without reactions, as a failed reaction read does.
