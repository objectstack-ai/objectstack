---
"@objectstack/plugin-approvals": patch
---

Clause-②: no
Metadata-protocol: none

fix(approvals): an approval history entry's page shows the step by its name, not its code

The page of one approval history entry (`sys_approval_action`) showed the step's machine name, such as `dual_signoff`, under the title and in a Step field beside the Approval Step field that already held the name. The line under the title is now the step's label, in the reader's language where the flow's translation names it, and the machine name is no longer drawn on the page.

`step_name` is still stored, and an API read, a filter or the list search that uses it answers as before. An entry whose request gives no step label is labelled from its own `step_name`, as words, when it is written and at the next start for stored entries.
