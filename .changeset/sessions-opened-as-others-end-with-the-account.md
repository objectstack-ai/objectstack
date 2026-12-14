---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): ending a user's sessions also ends the sessions they opened as other users

Clause-②: no
Metadata-protocol: none

A platform administrator can open a session as another user. Until now, the actions that end every session of an account ended only the sessions the account signed in as itself. A session the account had opened as someone else kept working after the account was banned, deleted, had its password reset or changed with its other sessions ended, or had all its sessions revoked.

Each of these actions now also ends the sessions the account opened as other users:

- removing the user (`/admin/remove-user`), and self-service deletion where it is enabled;
- banning the user, through the platform's `/admin/ban-user`, the vendor route, and `/admin/update-user` with `banned: true`;
- a directory (SCIM) deactivation;
- a password reset (`/reset-password`, `/phone-number/reset-password`, `/email-otp/reset-password`), and the one-step invitation acceptance that replaces a password;
- `/change-password` with `revokeOtherSessions`;
- `/revoke-sessions`, `/revoke-other-sessions` and `/admin/revoke-user-sessions`;
- proving the mailbox of an unverified account through a magic link or an email code.

An ended session keeps its row, with `revoked_at` set and a `revoke_reason` from the existing values: `admin` for an administrator's action or a directory deactivation, `user_revoked` for the account owner's own action, and `password_reset` for a reset. If the platform cannot end them all, the action answers an error and can be run again. The platform ban reports it as a step that did not finish, and a directory deactivation logs it at `error`. No configuration changes.
