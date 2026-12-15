---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

fix(auth): sessions a deleted sign-in provider vouched for end, including those opened during an upgrade

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) No authorable key, value or export is added, removed, renamed or re-shaped. `sys_session` gains an internal, read-only column the platform writes itself, and what changes is which sessions stay live on a deployment that uses single sign-on: no stored metadata row, registry key or authored value moves, so there is nothing for a migration to rewrite. -->

Every session this version opens records how it was signed in: its single sign-on provider, or none for a password or any other sign-in (`sys_session.sso_provider_recorded`, an internal column no read path serves). On a deployment that uses single sign-on, a live session that records neither, because an earlier version opened it, is ended (`revoke_reason` `sso_sign_in_renewal`) at every start and whenever an SSO provider is deleted, beside the sessions that record that provider. Deleting a provider therefore ends every session it vouched for, including sessions opened before this release and sessions an earlier version's node opens during a rolling upgrade.

**Upgrade note.** After upgrading, on a deployment that uses single sign-on, everyone whose session was opened by an earlier version signs in once more, at the first start of the new version. A user who signs in on a node still running the earlier version during a rolling upgrade signs in once more at the next start or provider delete. Nothing needs to be configured, and nothing is recorded: once every session records how it was signed in, a start ends nothing. Deployments without single sign-on are not affected.

A deployment counts as using single sign-on when it stores an SSO provider, a session that recorded a provider, a group mapping of an SSO provider, or an audit log entry about an SSO provider. If you removed every single sign-on provider before this release, end all sessions (have everyone sign in again) after upgrading.

This rule ends a session by writing its `sys_session` row. A deployment that keeps sessions in its own session store (a host-supplied better-auth `secondaryStorage`) ends them through that store: after upgrading, and whenever it deletes a provider.

The start logs at `info` how many sessions it ended; a start that cannot finish logs at `error` and tries again at the next start. A single sign-on sign-in whose provider cannot be recorded (said at `error`) keeps no record of how it was signed in, so it too is ended at the next start or provider delete.
