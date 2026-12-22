---
'@object-ui/app-shell': patch
---

fix(app-shell): the inbox keeps mentions on different records as separate entries

Clause-②: no
Metadata-protocol: none

The bell, the inbox page and the phone bar grouped notifications by topic and title. A mention's title names the person and not the record, so mentions on two records became one entry that opened only the newest record and marked both read.

A group is now one topic, one title and one linked record or approval request. Mentions on two records are two entries: each opens its own record, and opening one leaves the other unread. Several mentions on one record still fold into one entry, although each link names its own comment. A notification with no link, such as a recurring digest, groups as before. Approval notices for different requests that share a title are now separate entries as well, so the badge counts each of them.
