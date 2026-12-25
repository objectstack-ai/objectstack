---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth)!: removing a member ends their calendar links and AI client connections of that organization, so adding them back does not revive them

Clause-②: yes (narrowing) — enlarged: `@objectstack/plugin-auth` exports `endLinksAndConnectionsOfEndedMembership` and the type `EndedMembershipAccessOutcome`. Narrowed: when a membership ends, every calendar link the person made in that organization is now deleted (`sys_calendar_feed`), and every AI client they authorized there is withdrawn (its `sys_oauth_consent` row and refresh tokens are deleted), where the rows stayed and the same link and the same connection served the organization's data again as soon as the person was a member again.
Metadata-protocol: none
Skills-docs: none — no skill under `skills/**` teaches what a member removal does to calendar links or connected AI clients; `content/docs/permissions/authentication.mdx` states the new rule in this change.

<!-- adr-0087: not-required (no-migration-prescription) No schema key, accepted value or metadata type is added, removed, renamed or re-shaped. The change is a runtime delete of rows a person created (calendar links, OAuth consents and refresh tokens) when a membership ends, so there is nothing stored in metadata for a migration to rewrite and no tombstone. -->

**BREAKING** for a deployment that removes people from an organization and adds them back later, and counts on their old calendar links or connected AI clients working again. Removing a member, their leaving, and every other way a membership row ends through the data engine (a direct or bulk delete, the deletion of the organization through its own route, a membership moved to another organization) now ends both, as it already revokes the person's API keys of that organization. Neither can be restored.

- A calendar app subscribed with such a link gets a `404`, as it already did while the person was out, and still does after they are back.
- A connected AI client is refused `401` on its next call, where it was answered an empty result while the person was out. That includes an access token issued before the removal, which is otherwise valid for up to an hour. Its refresh token mints nothing.
- This reaches every OAuth client the person authorized in that organization, an application that signs people in through this platform included, not only AI clients. One exception: a client an administrator registered with `skip_consent` stores no consent to withdraw, so an access token it already holds works again after a return, until it expires (one hour at most).
- Links and AI clients of the person's other organizations are untouched, also when the same client is authorized in both. A client authorized with no organization is withdrawn only when the person's last membership ends.
- If a link or a client cannot be ended, **Remove Member** and leaving still succeed, and the server logs one error that says what to end by hand.
- A host or a script that rebuilds memberships by deleting the rows and inserting them again ends the links and connections on every pass. Change the row in place instead.

New for a host that removes memberships below the data engine, where no hook runs: call `endLinksAndConnectionsOfEndedMembership(engine, { userId, organizationId }, { logger })` after the membership has ended, beside `revokeApiKeysOfEndedMembership`. It never throws, and answers an `EndedMembershipAccessOutcome` (`calendarLinks`, `connections`, `complete`).

What to do: after adding someone back, have them make a new link from the calendar view and subscribe again, and authorize their AI client again. No migration or backfill runs: the links and connections of a person who was removed before this version stay, and work again if the person is added back. Delete those `sys_calendar_feed` rows and withdraw those AI clients (`POST /api/v1/auth/admin/authorized-clients/withdraw`) before adding such a person back.
