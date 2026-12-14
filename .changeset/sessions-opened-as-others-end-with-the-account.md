---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): ending a user's sessions also ends the sessions they opened as other users

Clause-②: no
Metadata-protocol: none

Every action that ends all of an account's sessions now ends the sessions the account opened as other users too.

The actions are:

- removing the user (`/admin/remove-user`), and self-service deletion where it is enabled;
- banning the user, through the platform's `/admin/ban-user`, the vendor route, and `/admin/update-user` with `banned: true`;
- a directory (SCIM) deactivation;
- a password reset (`/reset-password`, `/phone-number/reset-password`, `/email-otp/reset-password`), and the one-step invitation acceptance that replaces a password;
- `/change-password` with `revokeOtherSessions`;
- `/revoke-sessions`, `/revoke-other-sessions` and `/admin/revoke-user-sessions`;
- proving the mailbox of an unverified account through a magic link or an email code.

An ended session keeps its row, with `revoked_at` set and a `revoke_reason` from the existing values: `admin` for an administrator's action or a directory deactivation, `user_revoked` for the account owner's own action, and `password_reset` for a reset. If the platform cannot end them all, the action answers an error and can be run again. The platform ban reports it as a step that did not finish, and a directory deactivation logs it at `error`. No configuration changes.

Sessions opened as another user before this release end at upgrade: at the first boot on this release, before the server serves a request, each still-live session opened as another user that was opened more than an hour ago, or whose stored expiry lies more than an hour after it was opened, ends. Its row stays, with `revoked_at` set and `revoke_reason` `absolute_max`. The step runs at every boot and ends nothing once those sessions are gone; if the database refuses it, the boot continues and the server logs it at `error`, and the next restart runs it again.
