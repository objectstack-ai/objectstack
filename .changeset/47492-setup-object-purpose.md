---
"@objectstack/platform-objects": patch
"@objectstack/service-messaging": patch
"@objectstack/plugin-sharing": patch
"@objectstack/plugin-approvals": patch
"@objectstack/lint": patch
---

feat(setup): the pages the system keeps say what they govern and when they are needed

Clause-②: yes (widening)
Metadata-protocol: none

- **Descriptions.** Thirteen objects listed in Setup, such as Search Terms, Exchange Rates, Record Shares and Delivery Log, say what the page governs and whom or what it affects, in all eleven languages. The Approval Delegations description stays as it was.
- **Empty states.** An empty page says when it is needed or when to come back to it, in place of the general sentence about approvals, shares and invitations, which was wrong for most of these pages.
- **New list views.** `sys_search_term` declares `all_terms` and `sys_knowledge_sync_state` declares `all_sources`, with the columns their lists already showed, so that they can carry an empty state.
