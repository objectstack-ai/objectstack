---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a password reset ends every OAuth grant the account holds, whatever plugins are mounted now

Clause-②: no
Metadata-protocol: none

Who sees it: any account whose password is reset (the emailed link, the texted code, an administrator's forced reset with revocation on, or `os user set-password`) while it holds stored OAuth consents, refresh or access tokens, or approved device sign-ins.

- Every reset ends those grant rows through the project database, as it already ends the OAuth applications and SCIM credentials the account registered, whatever plugins are mounted now. The rows of every other account are untouched.
- Leaving development mode, which retires what the development seed accounts were issued, ends their grants the same way.
- Every reset chooses where the grants are kept the same way: the project database when the data engine can read, otherwise better-auth's own adapter. With no data engine, the self-service reset and an administrator's forced reset both end them through that adapter; the forced reset still reports its revocation incomplete.
