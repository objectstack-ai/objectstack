---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a session opened as another user keeps the expiry it was minted with

Clause-②: no
Metadata-protocol: none

When an administrator signs in as another user, the session that opens lasts one hour from the moment it is opened: a session opened as another user keeps its minted expiry on every lane (bearer or cookie), reading it never extends it, and no renewal can carry it past one hour from when it was opened.

Ordinary sessions are unchanged and still renew as before. Nothing an author can write changes, and no configuration is needed.
