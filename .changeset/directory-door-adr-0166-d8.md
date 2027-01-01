---
"@objectstack/plugin-auth": minor
"@objectstack/platform-objects": minor
"@objectstack/spec": minor
"@objectstack/cli": minor
"@object-ui/i18n": minor
"@object-ui/console": minor
---

Clause-②: yes (narrowing)
Metadata-protocol: added

<!-- adr-0087: not-required (no-migration-prescription) no metadata an author writes changes: what narrows is a host that composes the kernel in code without a crypto provider, and the repair is one call in that host's own code, which no rewrite of stored metadata can make -->

A package that reads an organization's directory can now create its people and follow those who leave, through one door in the server process: `directoryDoor()` of the `auth` service (ADR-0166 D8). No sync ships with it. Without one, only the removal of a link changes, as said at the end.

- The door creates a person together with their link to a sign-in provider that declares `linkByIdentity`, and gives them no password and no permission. It puts a link on hold, disables and restores people, and refuses what the record says it must.
- Signing in through a link on hold is refused with the new code `SIGN_IN_METHOD_HELD`, and the sign-in page says to ask an administrator. A link on hold no longer counts as a way to sign in: unlinking the only other one is refused, and the protection of the last administrator does not count it.
- `sys_user.ban_cause` has a new value, `directory_sync_disabled`. `sys_user` and `sys_account` gain hidden, read-only columns for what the door has to know: `ban_ended_at`, `ban_lifted_at`, `directory_disable_lifted_at`; `held_at`, `held_by`, `hold_notice_at`, `hold_return_from`.
- Removing a link of such a provider, by an unlink, a reset or a deletion, leaves a keyed digest of the directory's id behind, so that a sync does not create the person again. `os user set-password` leaves it too, made with the server's key where the command can read it (`OS_SECRET_KEY` or the key file); where it cannot, a sync creates nobody for that provider until a platform administrator drops its records.
- While a declared sync is on, minting a SCIM credential is refused with `409 RESOURCE_CONFLICT`.

**BREAKING**, for a host that composes the kernel in code and hands its data engine no crypto provider: removing a link of a `linkByIdentity` provider is now refused, because the digest above cannot be made. An unlink and a deletion of the person answer `503 SERVICE_UNAVAILABLE` and change nothing. A password reset sets the new password and leaves the link: an administrator's answers `revoked.complete: false`, the person's own answers the `503`. Call `engine.setCryptoProvider(provider)` before the first removal, for example with the `LocalCryptoProvider` of `@objectstack/service-settings`. `os serve` already does this, so a served deployment changes nothing.
