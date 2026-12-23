---
'@objectstack/spec': patch
'@objectstack/platform-objects': patch
'@objectstack/plugin-auth': patch
'@objectstack/runtime': patch
'@objectstack/service-settings': patch
'@objectstack/plugin-security': patch
'@objectstack/cli': patch
'@objectstack/plugin-email': patch
---

feat(plugin-auth): private calendar subscription links for calendar views (iCal feed)

Clause-②: yes
Metadata-protocol: none

A member can now subscribe to a calendar view from Apple Calendar, Google Calendar or Outlook through a private link (#39920). The link is a read-only iCal (`.ics`) feed of that one view, read with the link owner's access on every refresh.

- **The doors** (`@objectstack/plugin-auth`). `POST /api/v1/calendar-feeds` makes the signed-in member's link for one calendar view (`{ object, view, recordUrlBase? }`; an interactive session only, never an API key) and answers the raw link once. `POST /api/v1/calendar-feeds/:id/reset` replaces the secret, so the old link stops working at once. `DELETE /api/v1/calendar-feeds/:id` deletes it (the own-row delete door). `GET /api/v1/calendar-feeds/:token/calendar.ics` is the feed a calendar app polls: no session and no key, the token is the credential. Only `sha256(token)` is stored.
- **What the feed holds.** The view's records from three months back to twelve months ahead (at most 1000), mapped by the view's existing calendar settings (`startDateField`, `endDateField`, `titleField`, `allDayField`). A date field gives an all-day event; a date-time is written in UTC so each calendar app shows it in its own time zone. Each event's id is the record's, so an edit updates the event instead of duplicating it, and its description links back to the record. The view's filter is applied as it is now, and rows and fields the owner cannot read are not in the feed.
- **When a link stops working.** Every read judges the link again, and every link that does not serve answers the same `404 RESOURCE_NOT_FOUND`: a deleted or reset link, an owner who is banned (a directory deactivation bans) or no longer a member of the link's organization, a view that is gone or no longer a calendar view, and an organization that switched calendar subscriptions off.
- **The organization switch** (`@objectstack/service-settings`). A new tenant-scoped settings namespace `calendar_feeds` with one key, `enabled`, default on, under Setup → Login & Security → Calendar subscriptions. Off, no link of the organization serves and none can be made; on again, the links that were not deleted serve again.
- **The links list** (`@objectstack/platform-objects`). A new system object `sys_calendar_feed`, owner-only, listed under Account → Security → Calendar Subscriptions with Reset Link and Delete Link actions. Create, reset and delete are row writes, so the audit trail records each. Members get read on their own rows only (`@objectstack/plugin-security`).
- **Hosted kernels** (`@objectstack/runtime`, `@objectstack/spec`). The dispatcher's new `/calendar-feeds` domain forwards the four doors to the request kernel's `calendar-feeds` slot (`ICalendarFeedDoorsService.handleCalendarFeedDoor`), the bridge the personal-view and task doors use; the membership gate skips the `.ics` read only. `OwnDoorShape.method` now also accepts `GET`.
- **A password reset ends the links.** Every reset that ends an account's API keys deletes its calendar links too, in every organization: the self-service reset (its notice, `auth.password_reset_notice`, counts them in the new `calendarLinkCount` variable, `@objectstack/plugin-email`), the administrator's forced reset with revocation on (`revoked.calendarLinks` on the response, `revokedCalendarLinks` on the ledger row) `os user set-password` (`calendarLinksDeleted`) and the retirement of a development-seed account outside development mode (`calendarLinks` on each retired account). A password change keeps them. A deleted SSO provider's suspension of a user it left with no sign-in method deletes them too: the owner restores the suspended API keys after signing in again, and makes new links, since a deleted link cannot be restored. A link made or reset on an impersonation session is written naming the administrator (`impersonatedBy`) beside the member.
- A calendar link counts as a standing grant for the one-step invitation acceptance (`calendar_feed`), as an API key does, and the organization-ownership census lists the new object (`@objectstack/cli`).

Nothing an author writes changes: the mapping reuses the calendar view's existing settings.
