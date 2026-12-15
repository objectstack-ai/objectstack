---
'@objectstack/plugin-auth': patch
---

feat(auth): a platform administrator can remove another person's linked sign-in method (`POST /api/v1/auth/admin/unlink-account`)

Clause-②: yes (widening)
Metadata-protocol: none

The vendor's `/unlink-account` removes only the caller's own bindings, so a wrong binding stayed until its owner removed it. The new route (ADR-0166 D5) takes `{ userId, accountId }`, where `accountId` is the linked account's row id as `list-accounts` answers it, behind the platform-administrator gate that the other `/admin/*` user doors use, run before the body is read. It refuses, changing nothing: the administrator's own sign-in method (`400 INVALID_REQUEST`), a row that is not that person's (`404 RESOURCE_NOT_FOUND`, the same answer as an unknown id), and with `409 RESOURCE_CONFLICT` the person's password row, the hosting platform's own sign-in (`objectstack-cloud`) and the person's only way to sign in, with `error.details.reason` naming which. A success records the provider as unlinked before it deletes the row, as a person's own unlink does, so the provider does not link the person again on its own; a record that cannot be written refuses the unlink with `503 SERVICE_UNAVAILABLE` and the method stays linked. No session is ended. One `identity_unlinked` audit row names the administrator as actor, and the person is told by in-app message and email (topic `auth.identity_unlinked`, texts in 11 languages) which sign-in method was removed, in the organization a new session of theirs opens in; a person in no organization is not told, and the answer says `notified: false`. A notice that cannot be sent never fails the unlink. The route is `server-only`: no SDK method builds its URL. Nothing to migrate.
