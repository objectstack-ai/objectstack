---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a password reset ends every OAuth grant the account holds, whatever plugins are mounted now

Clause-②: no
Metadata-protocol: none

Who sees it: any account whose password is reset (the emailed link, the texted code, an administrator's forced reset with revocation on, or `os user set-password`) while it holds stored OAuth consents, refresh or access tokens, or approved device sign-ins.

- **Before:** the self-service reset and the administrator's forced reset ended those grant rows only for the plugins mounted at that moment. Rows of a plugin not mounted at that moment were left in place.
- **Now:** every reset ends them through the project database, as the operator's reset already did and as every reset already ends the OAuth applications and SCIM credentials the account registered. The rows of every other account are untouched. Leaving development mode, which retires what the development seed accounts were issued, ends their grants the same way.
- A manager with no data engine (better-auth's in-memory store) still ends them through better-auth's own adapter.
