---
"@objectstack/platform-objects": patch
"@objectstack/plugin-approvals": patch
---

fix(setup): the approval menu entries are named as the pages they open

Clause-②: yes (widening)
Metadata-protocol: none

- Setup's entry for `sys_approval_request` reads Approval Requests (was Requests), and 审批请求 in Simplified Chinese (was 审批申请), as its page and the rest of the product do. Spanish and Japanese say the whole name too.
- Setup's entry for `sys_approval_delegation` reads Approval Delegations (was Delegations (OOO)). The nine languages that carried a bracketed addition drop it.
- The menu search still finds both entries by their former names, and says so. In Chinese it now shows the whole former name of the delegations entry, 审批委派（外出）, where it showed 外出.
