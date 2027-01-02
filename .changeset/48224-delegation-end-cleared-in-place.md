---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): an approval delegation's end cleared in a list cell or on the record page asks before it is saved

Clause-②: yes (widening)
Metadata-protocol: none

- The form already asked before it saved an approval delegation with no end date. Clearing **Valid Until** in a cell of the list, or in place on the record page, still stored it at once. Both now ask the same question, with whose new approvals go to whom. **Save without an end date** saves once; **Set an end date** sends nothing, and the field says "Not saved."
- One save that clears the end of several delegations asks once about all of them. A save from the form is not asked about twice. Nothing changes for the data API.
- In Chinese, simplified and traditional, the question now calls the field by its own name (失效时间, 失效時間), not 结束时间.
