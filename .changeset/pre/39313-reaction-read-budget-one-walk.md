---
'@object-ui/app-shell': patch
---

**Shipped in 19.0.0-next.4**, whose CHANGELOG missed this entry; listed here one prerelease late.

fix(app-shell): a record discussion's reaction read counts the row budget over the whole thread, as the record page does

Clause-②: no
Metadata-protocol: none

On a deployment with a row budget (`OS_DATA_QUERY_ROW_BUDGET`), the record page payload refuses a discussion's reactions when the thread's reaction rows together are past the budget, while the list page's comments and the phone comments page read a thread of more than 100 comments in batches of 100 comment ids and let the budget judge each batch alone. So a thread whose reactions together were past the budget, with no batch past it, showed its reactions on those surfaces and none on the record page. Those surfaces now read the batches as one read: when more than one batch has reactions, the server is asked its own budget rule of the whole read (one extra one-row read), and rows together past the budget show the comments without reactions, as the record page does; reactions that fit are all shown, as before.
