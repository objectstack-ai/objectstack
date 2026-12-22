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

- When a count cannot be read, the `503` that refuses the delete names which one.

A user who keeps a password or another linked provider keeps their links. So does one who can still sign in with no linked account: with a verified phone number where texted sign-in codes are on and deliverable, or with an email address of their own where emailed sign-in links are on and mail is delivered. That user's API keys are suspended as before, since a key can be restored.
