---
"@objectstack/plugin-auth": minor
"@objectstack/platform-objects": minor
"@objectstack/spec": minor
"@objectstack/cli": minor
"@object-ui/i18n": minor
"@object-ui/console": minor
---

Clause-②: yes (widening)
Metadata-protocol: added

A package that reads an organization's directory can now create its people and follow those who leave, through one door in the server process: `directoryDoor()` of the `auth` service (ADR-0166 D8). No sync ships with it. Without one, only the removal of a link changes: it leaves the record described below.

- The door creates a person together with their link to a sign-in provider that declares `linkByIdentity`, and gives them no password and no permission. It puts a link on hold, disables and restores people, and refuses what the record says it must.
- Signing in through a link on hold is refused with the new code `SIGN_IN_METHOD_HELD`, and the sign-in page says to ask an administrator. A link on hold no longer counts as a way to sign in: unlinking the only other one is refused, and the protection of the last administrator does not count it.
- `sys_user.ban_cause` has a new value, `directory_sync_disabled`. `sys_user` and `sys_account` gain hidden, read-only columns for what the door has to know: `ban_ended_at`, `ban_lifted_at`, `directory_disable_lifted_at`; `held_at`, `held_by`, `hold_notice_at`, `hold_return_from`.
- Removing a link of such a provider, by an unlink, a reset (`os user set-password` too) or a deletion, leaves a keyed digest of the directory's id behind, so that a sync does not create the person again. Where there is no crypto key to make it with, or `os user set-password` does not find the key the server uses, the link is removed all the same, and a sync creates nobody for that provider until the server has a crypto provider and a platform administrator drops the records it cannot read. The ids recorded under the server's own key stay removed. The dropped ones are forgotten, so after a drop the door refuses what the sync would create by itself until a platform administrator has confirmed a new list.
- While a declared sync is on, minting a SCIM credential is refused with `409 RESOURCE_CONFLICT`.
