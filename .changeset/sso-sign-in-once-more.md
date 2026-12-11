---
'@objectstack/plugin-auth': patch
'@objectstack/platform-objects': patch
---

fix(auth): every session a single sign-on provider vouched for ends when the provider is deleted, including sessions opened before this release

Clause-②: no
Metadata-protocol: none

**Upgrade note.** After upgrading, on a deployment that uses single sign-on, everyone whose session was opened before sign-ins recorded their provider is asked to sign in once more, however they signed in. A session that already records its provider is left to the delete rule. This happens once, at the first start of the new version; nothing needs to be configured. From then on, deleting a single sign-on provider ends every session a sign-in through it opened.

A deployment counts as using single sign-on when it stores an SSO provider, a session that recorded a provider, a group mapping of an SSO provider, or an audit log entry about an SSO provider. Deployments without single sign-on are not affected. If you removed every single sign-on provider before this release, end all sessions (have everyone sign in again) after upgrading.

This rule ends a session by writing its `sys_session` row. A deployment that keeps sessions in its own session store (a host-supplied better-auth `secondaryStorage`) ends them through that store: after upgrading, and whenever it deletes a provider.

The sessions ended this way record `revoke_reason` `sso_sign_in_renewal`, and the start logs at `info` how many it ended. The step is recorded in the deployment ledger (`sys_migration`, id `sso-sign-in-renewal`), so later starts do not repeat it; if it cannot finish, it is logged at `error` and runs again at the next start. A deployment without the ledger (no `PlatformObjectsPlugin`) skips it, with a warning where it uses single sign-on.
