---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a password reset ends every OAuth grant the account holds, whatever plugins are mounted now

Clause-②: no
Metadata-protocol: none

Who sees it: any account whose password is reset (the emailed link, the texted code, an administrator's forced reset with revocation on, or `os user set-password`) while it holds stored OAuth consents, refresh or access tokens, or approved device sign-ins.

- Every reset ends those grant rows through the project database, as it already ends the OAuth applications and SCIM credentials the account registered, whatever plugins are mounted now. The rows of every other account are untouched.
- Leaving development mode, which retires what the development seed accounts were issued, ends their grants the same way.
- A manager with no data engine (better-auth's in-memory store) ends them through better-auth's own adapter.
