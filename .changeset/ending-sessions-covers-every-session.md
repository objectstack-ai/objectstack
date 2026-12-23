---
'@objectstack/plugin-auth': patch
---

fix(auth): ending an account's sessions ends every one of them, with the tokens applications hold from them

Clause-②: no
Metadata-protocol: none

- **Every door that ends sessions.** Signing out the other sessions, signing out everywhere, changing the password with the other sessions ended, a completed password reset, and an administrator's revoke of all sessions or ban end every session the account holds, whatever its size and history. The request answers an error when a session could not be read or ended.
- **Applications.** Each session that ends takes every access token and refresh token issued in it, by the rules already in force, and every application holding one that registered a back-channel logout address is told.
- **The list of sessions.** `GET /list-sessions` names every session in force.
