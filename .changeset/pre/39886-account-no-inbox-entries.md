---
'@objectstack/platform-objects': patch
---

**Shipped in 19.0.0-next.6**, whose CHANGELOG missed this entry; listed here one prerelease late.

feat(platform-objects): the Account app no longer lists Notifications and Approvals

Clause-②: no
Metadata-protocol: none

Who sees it: anyone who opens Account (the avatar menu's 「Account Settings」).

- **Before.** Account's sidebar had 「Notifications」 (a grid of your inbox messages) and 「Approvals」 (the Approvals Inbox), the same pages the bell and the workbench already open.
- **Now.** Each page has one menu home. Notifications are the bell's: its 「View all」 opens the inbox page inside the app you are in. Approvals are the workbench's 「Approvals」 entry; an approval opened from a notification or an e-mail link still lands in an app by the same order as before. Account keeps 「Notification Settings」 and 「My Organizations」 in that group.
- Packages that contribute into Account's 「Inbox」 group (`grp_account_inbox`) are unaffected: the group stays.
