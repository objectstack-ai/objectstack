---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a session opened as another user keeps the expiry it was minted with

Clause-②: no
Metadata-protocol: none

When an administrator signs in as another user, the session that opens lasts one hour from the moment it is opened, and reading it does not extend it. This now holds the same way whether the client sends the session as a bearer token or as a cookie, and it is enforced on the server: once the hour is up the session ends and the client is signed out of it.

Ordinary sessions are unchanged and still renew as before. Nothing an author can write changes, and no configuration is needed.
