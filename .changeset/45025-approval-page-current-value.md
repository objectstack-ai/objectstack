---
'@object-ui/app-shell': patch
---

fix(approvals): the approval request page shows the record's new values after a decision

Clause-②: no
Metadata-protocol: none

After Approve or Reject, "Current value" in the submitted record kept the values from before the decision until the page was reloaded, so one page said Approved at the top and Pending below it. The page now reads the record again once the decision is made, in place.
