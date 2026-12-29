---
"@object-ui/layout": patch
---

fix(layout): the count on a menu entry stands at the row's end

A sidebar entry's count (unread notifications, waiting approvals, an app's own `badge`) stood 24 px short of the row's end, in front of the space kept for the ⋯ button that shows only under the pointer. On a device that hovers it now stands at the end, and moves over while the button shows. Phones and touch devices keep its place. A name too long for the row is cut with an ellipsis and leaves the count whole.

Clause-②: no
Metadata-protocol: none
