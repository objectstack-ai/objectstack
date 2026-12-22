---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

fix(plugin-auth): deleting an SSO provider also deletes the calendar links of users it leaves with no way to sign in

Clause-②: yes (widening)
Metadata-protocol: none

GHSA-2mc8-pmvm-pwcx. Deleting an SSO provider (Setup's **Delete SSO Provider**, `POST /api/v1/auth/sso/delete-provider`) suspends the access of every user it leaves with no password and no other linked provider. The same step now deletes every calendar subscription link (`sys_calendar_feed`) such a user made, in every organization. An API key suspended there can be restored; a deleted link cannot, so its owner makes a new one from the view after signing in again.

- The confirmation counts the links apart from the keys (`calendarLinksDeleted` on `GET /api/v1/auth/admin/sso/delete-impact`) and says they cannot be restored. Links that cannot be counted refuse the delete `503`, as every other count there does.
- The delete's answer adds `deletedCalendarLinks`. A link that could not be deleted is reported as a suspension that did not complete (`dependentsRemoved: false`, and once at `error`).

A user who keeps a password or another linked provider keeps their links.
