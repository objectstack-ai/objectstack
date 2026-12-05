---
'@object-ui/app-shell': patch
---

fix(app-shell): a paged record discussion read ends its last page at the row budget, and a discussion past the budget is declined, never shown short

Clause-②: no
Metadata-protocol: none

On a deployment with both a data page size and a row budget (`OS_DATA_QUERY_ROW_BUDGET`), the list page's comments and the phone comments page read a record's discussion page by page, each page the first page's size. A later page that would walk past the budget is refused with `400 QUERY_ROW_BUDGET_EXCEEDED`, and the read kept the pages before it: a discussion that fits a budget the page size does not divide was shown short (page 3, budget 7: 6 of 7 comments), and a discussion past the budget was shown as its first pages with a count, while the record page showed the whole discussion or its "could not load" notice. The read now asks the refused page again with a smaller page, ending it at the budget, so a discussion that fits is read whole; a discussion with comments past the budget records the existing `declined` verdict, and those surfaces show the existing "We couldn't load the comments for this record." notice, as the record page does. The reaction read follows the same rule: reactions that fit are all shown, and reactions past the budget leave the comments shown without reactions.
