---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(app-shell): `current_user.organizationId` answers in the console what it answers on the server

Clause-②: yes
Metadata-protocol: none

A condition that reads `current_user.organizationId` (or `user.` / `ctx.user.` / `os.user.organizationId`) is now evaluated in the console with the organization the session is active in, or `null` when none is active or nobody is signed in. The server already bound this member; the console did not, so the condition failed to evaluate there and an action gated on it was hidden for everyone. The value follows a switch to another organization without a reload.

`buildExpressionUser(user, activeOrganizationId?)` takes the active organization id as a new, optional second argument. A caller that passes the user alone still compiles and gets `organizationId: null`; to bind the real value, pass `useAuth().session?.activeOrganizationId` and list it in the memo's dependencies.

The condition builder in Studio offers `user.organizationId` beside `user.id`, `user.email` and `user.isPlatformAdmin`. No metadata changed. Nothing to migrate.
