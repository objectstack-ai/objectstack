---
'@objectstack/plugin-security': minor
'@objectstack/plugin-auth': patch
'@objectstack/core': minor
'@objectstack/spec': patch
'create-objectstack': patch
'@objectstack/scenarios': patch
---

feat(plugin-security)!: a permission set given to a person directly must state its end date and its reason

Clause-②: yes (narrowing) — widened: three new exports of `@objectstack/core` (`ACCOUNT_CREATION_GRANT`, `markAccountCreationGrant`, `isAccountCreationGrantFor`); narrowed: the `sys_user_permission_set` write doors
Metadata-protocol: semantic
Skills-docs: follow-up #42755

<!-- adr-0087: registered direct-grant-end-date-and-reason-required -->

**BREAKING** accept-set narrowing of the `sys_user_permission_set` write doors, for a write by a person, an integration or a flow that runs as a user. No switch restores the old behaviour.

A permission set given to a person directly is an exception to what their positions give. Setup's dialog already asked for an end date and a reason, but the server accepted a grant with neither. Now:

- **Creating a grant** with no `valid_until` or no `reason` answers `400 VALIDATION_FAILED` with `required` at each one missing, in the caller's language, and nothing is stored. The answer is the same at the data API, `createMany`, `/batch`, both import doors, a flow and MCP.
- **Updating a grant** is refused when it clears either value. An update that moves the grant to another user or another permission set is judged as a new grant.

Unchanged: ending a grant early (`valid_until` set to now), any other edit of a grant stored earlier with no end date or no reason, system writes (seed data, the platform's own reconcilers), and the permission sets a new account starts with in Create User and Add SSO users.

What to change: send `valid_until` and `reason` with every grant your scripts, flows and integrations create. For access with no end date, give the person a position whose `permissionSets` name the set.

The last-administrator guard's refusal now says how to leave a platform administrator with no end date: create another user with the `admin_full_access` set, or declare a platform owner in `OS_PLATFORM_OWNER_EMAIL`.

The refusal for a window that ends before it starts no longer advises leaving Valid Until empty; it says Valid From may be empty for a grant that starts at once.

`@objectstack/core` exports `ACCOUNT_CREATION_GRANT`, `markAccountCreationGrant` and `isAccountCreationGrantFor`, the server-side mark the two account-creation routes set on their own write. A request cannot set it.

The scenario runner (`@objectstack/scenarios`) now sends both values when it gives a persona its permission set.
