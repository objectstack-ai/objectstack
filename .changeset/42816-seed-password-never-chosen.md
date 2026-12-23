---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth)!: a server outside development mode refuses to set the development seed password, so a first administrator can no longer sign up with it and be locked out

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no skill under `skills/**` teaches a password door or the development seed password; `content/docs/deployment/self-hosting.mdx` states the rule in this change

<!-- adr-0087: not-required (no-migration-prescription) No authorable key, accepted value, metadata type or public export changes, and no stored row is rewritten; what narrows is the answer the password doors give one password value on a server outside development mode. The one-line fix is in the body: choose a different password. -->

**BREAKING** for a caller that sets the development seed password (`admin123`, or the value `OS_SEED_ADMIN_PASSWORD` sets) on a server whose `NODE_ENV` is not `development`. The request is now refused. Choose a different password. No switch restores the old behaviour, and a server in development mode (`os dev`) is unchanged.

Such a server already refuses every sign-in with that password, but sign-up still accepted it. The first administrator of a new deployment could create an account with it, get one session, and then need `os user set-password` on the server to get back in.

Every door that sets a password now refuses it too, with `400 PASSWORD_POLICY_VIOLATION` and a sentence that asks for a different password: sign-up, password change, password reset (by email link, emailed code or texted code), the one-step invitation acceptance, set-initial-password, and an administrator's create-user and set-user-password. Nothing is written, and a reset link or an invitation stays usable with another password. An account already on that password is not touched: it is refused at sign-in as before, and `os user set-password` is still the way out.
