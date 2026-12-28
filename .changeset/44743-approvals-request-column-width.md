---
"@object-ui/console": patch
---

Approvals inbox: the Request and Requester columns keep a readable minimum width in a narrow window

Clause-②: no
Metadata-protocol: none

With the sidebar open in a window about 1044 px wide, the approvals table squeezed the Request column until Chinese text wrapped a few characters per line. Request and Requester now have a minimum width, like Record already had, so the table scrolls sideways and the Approve and Reject buttons stay in view. From a 928 px card up the table still fits without scrolling.
