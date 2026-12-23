---
'@objectstack/plugin-auth': patch
---

fix(auth): ending an account's sessions ends every one of them, with the tokens applications hold from them

Clause-②: no
Metadata-protocol: none

- **Every door that ends sessions.** Signing out the other sessions, signing out everywhere, changing the password with the other sessions ended, a completed password reset, and an administrator's revoke of all sessions or ban end every session the account signed in with, whatever its size and history. The request answers an error when one of those sessions could not be read or ended.
- **Applications.** Each session one of those doors ends, and each one an administrator ends by its id, takes every access token and refresh token issued in it, by the rules already in force, and every application holding one that registered a back-channel logout address is told. A token that could not be revoked, or an application that could not be told, is logged; the request still succeeds. The sessions the account opened as another user end as before, without this step.
- **The concurrent-session limit.** It counts every session in force, however many ended ones the account holds. The clean-up after a removed membership no longer counts ended sessions either.
- **The list of sessions.** `GET /list-sessions` names every session in force.
