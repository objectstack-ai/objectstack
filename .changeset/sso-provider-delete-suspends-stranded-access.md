---
'@objectstack/plugin-auth': minor
'@objectstack/platform-objects': minor
'@objectstack/core': minor
---

fix(plugin-auth)!: deleting an SSO provider suspends the access of every user it leaves with no other sign-in method

Clause-②: yes (narrowing)
Metadata-protocol: added

<!-- adr-0087: not-required (no-migration-prescription) no authorable key is removed or renamed and no stored row is rewritten; what narrows is which sessions, API keys and authorized-app grants stay live after an SSO provider is deleted, and a suspended credential has no rewritten form: its owner signs in again and restores the key -->

**BREAKING** accept-set narrowing of what stays live after `POST /api/v1/auth/sso/delete-provider` (Setup's **Delete SSO Provider**).

What each answer becomes:

- A user the delete leaves with no other sign-in method (no password and no other linked provider when the delete settles): sessions signed in another way stayed live → every live session of that user ends. Live API keys stayed live → each is revoked with the new `revoked_reason` value `sso_provider_deleted`. Authorized apps kept their access → their refresh tokens and the user's consent end, so the next connect asks again.
- A key revoked with `sso_provider_deleted` is restorable: its owner restores it after signing in again, or a platform administrator does (**Restore API Key**). A key revoked for any other reason is not restored by this rule.
- A session minted from another session (an impersonation session, the administrator's session rotated on the bearer lane after it, a device's session from a code approved in a session) recorded no provider → it records what its parent session records, so deleting that provider ends it too.
- An SSO sign-in whose provider cannot be read was recorded as a sign-in that is not SSO → it records neither a provider nor the marker, so the next provider delete or boot ends it; the failure is logged at `error`.
- A sign-in that completes while its provider is being deleted stayed live → it checks the provider again once its session records it, and ends that session when the provider is gone. A session minted from another session (above) is checked the same way once it exists.
- The delete confirmation adds `apiKeysSuspended` and `authorizedAppsSuspended`, and says that sessions signed in through the provider end, the deleting administrator's own included. The delete answer adds `suspendedUsers`, `suspendedApiKeys` and `endedAuthorizedApps`.

Added: the `sys_api_key.revoked_reason` option `sso_provider_deleted` (translations regenerated), and two internal `sys_device_code` columns (`sso_provider_id`, `sso_provider_recorded`) that carry the approving session's sign-in to the device's session.

Kept as before: a user who keeps a password or another linked provider is not touched; SCIM credentials and the OAuth applications a user registered are left as they are; config-declared SSO providers are unchanged.

The fix for a user whose key was suspended: sign in again (another sign-in method, or a new SSO provider an administrator links) and restore the key from the API Keys list.
