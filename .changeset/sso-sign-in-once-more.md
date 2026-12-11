---
'@objectstack/plugin-auth': patch
---

fix(auth): every session a single sign-on provider vouched for ends when the provider is deleted, including sessions opened before this release

Clause-②: no
Metadata-protocol: none

**Upgrade note.** After upgrading, people who signed in through single sign-on before this release are asked to sign in once more. This happens once, at the first start of the new version, and only on deployments that use single sign-on; nothing needs to be configured. From then on, deleting a single sign-on provider ends every session a sign-in through it opened.

The sessions ended this way record `revoke_reason` `sso_sign_in_renewal`, and the start logs at `info` how many it ended. The step is recorded in the deployment ledger (`sys_migration`, id `sso-sign-in-renewal`), so later starts do not repeat it; if it cannot finish, it is logged at `error` and runs again at the next start. A deployment without the ledger (no `PlatformObjectsPlugin`) skips it with a warning.
