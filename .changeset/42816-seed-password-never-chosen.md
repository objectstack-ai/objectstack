---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a server outside development mode refuses to set the development seed password, so a first administrator can no longer sign up with it and be locked out

Clause-②: no
Metadata-protocol: none

On a server that is not in development mode, every sign-in with the development seed password (`admin123`, or the `OS_SEED_ADMIN_PASSWORD` value) is refused. Sign-up still accepted it, so the first administrator of a new deployment could create an account with it, get one session, and then need `os user set-password` on the server to get back in.

Every door that sets a password now refuses it too, with `400 PASSWORD_POLICY_VIOLATION` and a sentence that asks for a different password: sign-up, password change, password reset, the one-step invitation acceptance, set-initial-password, and an administrator's create-user and set-user-password. Nothing is written, and a reset link or invitation stays usable. The sign-in refusal and development mode are unchanged.
