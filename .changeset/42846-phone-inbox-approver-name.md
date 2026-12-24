---
'@object-ui/app-shell': patch
'@objectstack/service-messaging': patch
'@objectstack/plugin-approvals': patch
---

fix: the phone's Notifications tab opens the inbox page, and an approval link's page names the approver

Clause-②: no
Metadata-protocol: none

- **Phone.** The bottom bar's Notifications tab, and the bell's "View all" and "Open" of a notification without a link, now lead to the inbox page (`/apps/APP/inbox`) instead of the notification object's list. Notifications about one record are one row there, so the page shows as many unread rows as the badge counts. On a phone, the browser's Back returns from an item to the list. An item that an address names is shown even after it was read, and an address whose item is gone shows the list.
- **Notification cards.** A card of the notification object's list no longer shows the recipient, an internal user id. Old addresses of that list still open it.
- **Approval links.** The confirm page behind an emailed approve or reject link shows the approver's name instead of an internal user id. An account without a name is shown as "The approver this link was sent to", never as an id or an email address. The requester row follows the same rule.
